import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { AidRequestStatus, EventStatus, ItemType, MembershipRole, RequestItemStatus } from '../../generated/prisma/enums.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { NoticeContext, shortText } from '../notification/notice-context.js';
import type { NotifySpecInput } from '../notification/notification.service.js';
import { recipients } from '../notification/recipients.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { LookupService } from '../lookup/lookup.service.js';
import { MembershipService } from '../organization/membership/membership.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { CreateRequestDto } from './dto/create-request.dto.js';
import type { ListRequestsQueryDto } from './dto/list-requests.dto.js';
import type { RequestItemInputDto } from './dto/request-item-input.dto.js';
import type { ListRequestsResponseDto, RequestItemResponseDto, RequestResponseDto } from './dto/request-response.dto.js';
import type { UpdateItemDto } from './dto/update-item.dto.js';
import type { UpdateRequestDto } from './dto/update-request.dto.js';
import { toRequestResponse } from './request.mappers.js';
import type { RequestPlaceInputDto } from './dto/request-place.dto.js';
import { RequestRepository, type ItemView, type RequestView } from './request.repository.js';

// The organization roles that create and edit their organization's requests (the same roles that edit inventory).
const REQUESTER_ROLES: readonly MembershipRole[] = [MembershipRole.ORG_ADMIN, MembershipRole.LEAD_COORDINATOR, MembershipRole.COORDINATOR];

type Access = 'manage' | 'view' | 'none';
type ResolvedItem = { categoryId: string; type: ItemType; unit: string };

@Injectable()
export class RequestService {
  constructor(
    private readonly repository: RequestRepository,
    private readonly lookupService: LookupService,
    private readonly membershipService: MembershipService,
    private readonly domainEvents: DomainEventService,
    private readonly storage: StorageService,
    private readonly notices: NoticeContext,
  ) {}

  // A member's own request, or (asOrganization) a request for the caller's organization's shortfall.
  // Inside an ACTIVE event, or with eventId null an appeal: funds only, outside any event (2026-12-01).
  // No administrator approval before it is public (2026-11-22 defaults).
  @Transactional()
  async createRequest(auth: AuthenticatedSession, eventId: string | null, dto: CreateRequestDto): Promise<RequestResponseDto> {
    if (eventId) {
      const event = await this.repository.findEventStatus(eventId);
      if (!event) throw new NotFoundException('Event not found');
      if (event.status !== EventStatus.ACTIVE) throw new ConflictException('Requests can only be created in an active event');
    }

    let requestingOrganizationId: string | null = null;
    if (dto.asOrganization) {
      const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
      if (!membership || !REQUESTER_ROLES.includes(membership.role)) {
        throw new ForbiddenException('Only an org admin, lead coordinator or coordinator can request for an organization');
      }
      if (eventId && !(await this.repository.hasActiveParticipation(eventId, membership.organizationId))) {
        throw new ForbiddenException("Your organization isn't taking part in this event");
      }
      requestingOrganizationId = membership.organizationId;
    }

    const locationId = await this.placeOf(dto);
    const requester = { submittedById: auth.accountId, requestingOrganizationId };
    const items = [];
    for (const [index, item] of dto.items.entries()) {
      const resolved = await this.resolveItem(item.categoryId, item.unit, `Item ${index + 1}: `);
      if (!eventId) requireFunds(resolved, `Item ${index + 1}: `);
      items.push({
        ...resolved,
        description: item.description,
        targetQuantity: normalize(item.targetQuantity),
        fundsRecipientWalletId: await this.fundsRecipient(resolved.type, requester),
      });
    }

    const request = await this.repository.createRequest({ eventId, ...requester, locationId, title: dto.title, description: dto.description, items });

    const correlationId = randomUUID();
    await this.domainEvents.emit({
      log: {
        action: 'AID_REQUEST_CREATED',
        actorId: auth.accountId,
        subjectType: 'AidRequest',
        subjectId: request.id,
        correlationId,
        safeAfter: { eventId, requestingOrganizationId, locationId, status: 'OPEN' },
      },
      notify: await this.toLead(request.id, (context) => ({
        type: 'REQUEST_SUBMITTED',
        params: { requestTitle: context.requestTitle, eventTitle: context.eventTitle ?? '', itemCount: request.items.length },
      })),
    });
    for (const item of request.items) await this.logItemAdded(auth.accountId, request.id, item, correlationId);

    return this.withProgress(request);
  }

  // The managing view: the submitter of a member request, members of the requesting organization,
  // and the system admin. Anyone else gets 404; the public view is GET /public/events/{eventId}.
  async getRequest(auth: AuthenticatedSession, requestId: string): Promise<RequestResponseDto> {
    const request = await this.findRequest(requestId);
    if ((await this.access(auth, request)) === 'none') throw new NotFoundException('Request not found');
    return this.withProgress(request);
  }

  // The caller's own member requests (not their organization's), newest first.
  async listMine(accountId: string, query: ListRequestsQueryDto): Promise<ListRequestsResponseDto> {
    return this.list({ submittedById: accountId, requestingOrganizationId: null, eventId: query.eventId }, query);
  }

  // Any member of the organization: its requests, newest first.
  async listForOrganization(organizationId: string, query: ListRequestsQueryDto): Promise<ListRequestsResponseDto> {
    return this.list({ requestingOrganizationId: organizationId, eventId: query.eventId }, query);
  }

  // Title and description while the request is open; the location only until an item has a contribution.
  @Transactional()
  async updateRequest(auth: AuthenticatedSession, requestId: string, dto: UpdateRequestDto): Promise<RequestResponseDto> {
    const request = await this.findEditableRequest(auth, requestId);

    const changedText = (['title', 'description'] as const).filter((field) => dto[field] !== undefined && dto[field] !== request[field]);
    // A picked point is always a change; a shared place only when it differs.
    const locationChanged = dto.place !== undefined || (dto.locationId !== undefined && dto.locationId !== request.location.id);

    if (locationChanged) {
      if (dto.locationId !== undefined) await this.requireLocation(dto.locationId);
      for (const item of request.items) await this.repository.lockItem(item.id);
      const progress = await this.repository.findProgress(request.items.map((item) => item.id));
      if ([...progress.values()].some((p) => p.hasContribution)) {
        throw new ConflictException('The location is fixed once an item has a contribution');
      }
    }
    if (!locationChanged && changedText.length === 0) return this.withProgress(request);
    // Saved only once the change is allowed, so a refused edit leaves no stray place behind.
    const locationId = locationChanged ? await this.placeOf(dto as { locationId?: string; place?: RequestPlaceInputDto }) : undefined;

    const updated = await this.repository.updateRequest(request.id, {
      title: changedText.includes('title') ? dto.title : undefined,
      description: changedText.includes('description') ? dto.description : undefined,
      locationId,
    });

    await this.domainEvents.emit({
      log: {
        action: 'AID_REQUEST_UPDATED',
        actorId: auth.accountId,
        subjectType: 'AidRequest',
        subjectId: request.id,
        safeBefore: locationChanged ? { locationId: request.location.id } : {},
        safeAfter: { ...(locationId ? { locationId } : {}), ...(changedText.length ? { changedText } : {}) },
      },
    });

    return this.withProgress(updated);
  }

  @Transactional()
  async addItem(auth: AuthenticatedSession, requestId: string, dto: RequestItemInputDto): Promise<RequestItemResponseDto> {
    const request = await this.findEditableRequest(auth, requestId);
    const resolved = await this.resolveItem(dto.categoryId, dto.unit);
    if (!request.event) requireFunds(resolved);

    const item = await this.repository.createItem({
      requestId: request.id,
      ...resolved,
      description: dto.description,
      targetQuantity: normalize(dto.targetQuantity),
      fundsRecipientWalletId: await this.fundsRecipient(resolved.type, request),
    });
    await this.logItemAdded(auth.accountId, request.id, item);

    const progress = await this.repository.findProgress([item.id]);
    return toRequestResponse.item(item, progress.get(item.id)!);
  }

  // Before any contribution every term may change. After one, category, unit, type and recipient are
  // fixed and the target may only go up; the description may still be corrected. Never once the
  // target is met (data-model edit rules).
  @Transactional()
  async updateItem(auth: AuthenticatedSession, requestId: string, itemId: string, dto: UpdateItemDto): Promise<RequestItemResponseDto> {
    const request = await this.findEditableRequest(auth, requestId);
    const current = request.items.find((item) => item.id === itemId);
    if (!current) throw new NotFoundException('Item not found');

    await this.repository.lockItem(current.id);
    if (current.status !== RequestItemStatus.OPEN) throw new ConflictException('An item whose target is met can no longer be edited');
    const progress = (await this.repository.findProgress([current.id])).get(current.id)!;

    const categoryChanged = dto.categoryId !== undefined && dto.categoryId !== current.category.id;
    const unitChanged = dto.unit !== undefined && dto.unit !== current.unit;
    const target = dto.targetQuantity === undefined ? undefined : new Prisma.Decimal(dto.targetQuantity);
    const targetChanged = target !== undefined && !target.equals(current.targetQuantity);
    const descriptionChanged = dto.description !== undefined && dto.description !== current.description;

    if (progress.hasContribution) {
      if (categoryChanged || unitChanged) throw new ConflictException('Category and unit are fixed once the item has a contribution');
      if (targetChanged && target!.lessThan(current.targetQuantity)) throw new ConflictException('After a contribution the target can only go up');
    }

    const before: Record<string, string | null> = {};
    const after: Record<string, string | null> = {};
    const data: Parameters<RequestRepository['updateItem']>[1] = {};

    if (categoryChanged || unitChanged) {
      const resolved = await this.resolveItem(dto.categoryId ?? current.category.id, dto.unit ?? current.unit);
      if (!request.event) requireFunds(resolved);
      const recipient = resolved.type === current.type ? current.fundsRecipientWalletId : await this.fundsRecipient(resolved.type, request);
      const changes = { categoryId: [current.category.id, resolved.categoryId], type: [current.type, resolved.type], unit: [current.unit, resolved.unit], fundsRecipientWalletId: [current.fundsRecipientWalletId, recipient] } as const;
      for (const [field, [was, now]] of Object.entries(changes)) {
        if (was === now) continue;
        before[field] = was;
        after[field] = now;
        Object.assign(data, { [field]: now });
      }
    }
    if (targetChanged) {
      before.targetQuantity = current.targetQuantity.toString();
      after.targetQuantity = target!.toString();
      data.targetQuantity = target!.toString();
    }
    if (descriptionChanged) data.description = dto.description;

    if (Object.keys(data).length === 0) return toRequestResponse.item(current, progress);

    const updated = await this.repository.updateItem(current.id, data);
    await this.domainEvents.emit({
      log: {
        action: 'REQUEST_ITEM_UPDATED',
        actorId: auth.accountId,
        subjectType: 'RequestItem',
        subjectId: current.id,
        safeBefore: before,
        safeAfter: { ...after, ...(descriptionChanged ? { changedText: ['description' as const] } : {}) },
      },
      notify: await this.toLead(request.id, (context) => ({
        type: 'REQUEST_ITEM_CHANGED',
        params: { requestTitle: context.requestTitle, itemDescription: shortText(updated.description) },
      })),
    });

    return toRequestResponse.item(updated, progress);
  }

  // ── Shared steps ──

  // New or changed needs are the lead's to allocate: its LEAD_COORDINATORs hear of them.
  private async toLead(
    requestId: string,
    notice: (context: Awaited<ReturnType<NoticeContext['request']>>) => Pick<NotifySpecInput, 'type' | 'params'>,
  ): Promise<NotifySpecInput[]> {
    const context = await this.notices.request(requestId);
    const lead = recipients.lead(context.leadOrganizationId);
    if (lead.length === 0) return [];
    return [{ ...notice(context), to: lead, subjectType: 'AidRequest', subjectId: requestId } as NotifySpecInput];
  }

  private async list(where: Prisma.AidRequestWhereInput, query: ListRequestsQueryDto): Promise<ListRequestsResponseDto> {
    const { items, total } = await this.repository.findManyRequests(where, query);
    const progress = await this.repository.findProgress(items.flatMap((request) => request.items.map((item) => item.id)));
    return { items: items.map((request) => toRequestResponse.request(request, progress, this.storage.media)), total, limit: query.limit, offset: query.offset };
  }

  private async findRequest(requestId: string): Promise<RequestView> {
    const request = await this.repository.findRequest(requestId);
    if (!request) throw new NotFoundException('Request not found');
    return request;
  }

  // 404 for anyone who can't see it, 403 for a viewer who can't edit, 409 once the event or the
  // request no longer allows edits.
  private async findEditableRequest(auth: AuthenticatedSession, requestId: string): Promise<RequestView> {
    const request = await this.findRequest(requestId);
    const access = await this.access(auth, request);
    if (access === 'none') throw new NotFoundException('Request not found');
    if (access === 'view') throw new ForbiddenException("Your role can't edit this request");

    // An appeal has no event, so only its own status limits edits.
    if (request.event) {
      if (request.requestingOrganizationId && !(await this.repository.hasActiveParticipation(request.event.id, request.requestingOrganizationId))) {
        throw new ForbiddenException('Your organization is no longer taking part in this event');
      }
      if (request.event.status !== EventStatus.ACTIVE) throw new ConflictException('Requests can only be edited while the event is active');
    }
    if (request.status !== AidRequestStatus.OPEN) throw new ConflictException('A request whose target is met can no longer be edited');
    return request;
  }

  private async access(auth: AuthenticatedSession, request: RequestView): Promise<Access> {
    if (!request.requestingOrganizationId) return request.submittedById === auth.accountId ? 'manage' : auth.platformRole === 'SYSTEM_ADMIN' ? 'view' : 'none';
    if (auth.platformRole === 'SYSTEM_ADMIN') return 'view';

    const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
    if (membership?.organizationId !== request.requestingOrganizationId) return 'none';
    return REQUESTER_ROLES.includes(membership.role) ? 'manage' : 'view';
  }

  // The request's location id: the shared place given, or a new place for the point picked on the map.
  private async placeOf(dto: { locationId?: string; place?: RequestPlaceInputDto }): Promise<string> {
    if (dto.place) return this.lookupService.createRequestPlace(dto.place);
    await this.requireLocation(dto.locationId!);
    return dto.locationId!;
  }

  private async requireLocation(locationId: string): Promise<void> {
    if (!(await this.lookupService.isSharedLocation(locationId))) throw new BadRequestException('Unknown location');
  }

  // The item's type comes from its category; the unit must be one the category allows.
  private async resolveItem(categoryId: string, unit: string, prefix = ''): Promise<ResolvedItem> {
    const category = await this.lookupService.findCategoryById(categoryId);
    if (!category || !category.active) throw new BadRequestException(`${prefix}Unknown category`);
    if (!category.allowedUnits.includes(unit)) throw new BadRequestException(`${prefix}Unit must be one of: ${category.allowedUnits.join(', ')}`);
    return { categoryId, type: category.supportedType, unit };
  }

  // A funds item pays the requester: the member's own wallet, or the requesting organization's wallet.
  // Organization wallets are provisioned in S6, so until then an organization can't request funds.
  private async fundsRecipient(type: ItemType, requester: { submittedById: string; requestingOrganizationId: string | null }): Promise<string | null> {
    if (type !== ItemType.FUNDS) return null;
    if (requester.requestingOrganizationId) {
      const wallet = await this.repository.findOrganizationWalletId(requester.requestingOrganizationId);
      if (!wallet) throw new ConflictException("Your organization has no wallet yet, so it can't request funds");
      return wallet;
    }
    const wallet = await this.repository.findPersonalWalletId(requester.submittedById);
    if (!wallet) throw new ConflictException('Your account has no wallet to receive funds');
    return wallet;
  }

  // An item added with a new request is announced with the request (correlationId set), not on its own.
  private async logItemAdded(actorId: string, requestId: string, item: ItemView, correlationId?: string): Promise<void> {
    await this.domainEvents.emit({
      notify: correlationId
        ? []
        : await this.toLead(requestId, (context) => ({
            type: 'REQUEST_ITEM_ADDED',
            params: { requestTitle: context.requestTitle, itemDescription: shortText(item.description) },
          })),
      log: {
        action: 'REQUEST_ITEM_ADDED',
        actorId,
        subjectType: 'RequestItem',
        subjectId: item.id,
        correlationId,
        safeAfter: {
          requestId,
          categoryId: item.category.id,
          type: item.type,
          unit: item.unit,
          targetQuantity: item.targetQuantity.toString(),
          fundsRecipientWalletId: item.fundsRecipientWalletId,
          status: 'OPEN',
        },
      },
    });
  }

  private async withProgress(request: RequestView): Promise<RequestResponseDto> {
    const progress = await this.repository.findProgress(request.items.map((item) => item.id));
    return toRequestResponse.request(request, progress, this.storage.media);
  }
}

// An appeal takes funds only: stock needs someone to allocate them, and only an event has a lead (2026-12-01).
function requireFunds(item: ResolvedItem, prefix = ''): void {
  if (item.type !== ItemType.FUNDS) throw new BadRequestException(`${prefix}An appeal can only ask for funds`);
}

// "100.500" and "100.5" are the same target; store and log one spelling.
function normalize(quantity: string): string {
  return new Prisma.Decimal(quantity).toString();
}
