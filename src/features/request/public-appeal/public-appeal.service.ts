import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { StorageService } from '../../storage/storage.service.js';
import type { ListPublicAppealsQueryDto, ListPublicAppealsResponseDto, PublicAppealDto } from '../dto/public-appeal.dto.js';
import { toRequestResponse } from '../request.mappers.js';
import { type ItemProgress, type PublicRequestView, RequestRepository } from '../request.repository.js';

const ZERO = new Prisma.Decimal(0);

// The signed-out view of appeals: funds-only requests outside any event (2026-12-01). Publication is not
// verification of the need, as for event requests.
@Injectable()
export class PublicAppealService {
  constructor(
    private readonly repository: RequestRepository,
    private readonly storage: StorageService,
  ) {}

  async listAppeals(query: ListPublicAppealsQueryDto): Promise<ListPublicAppealsResponseDto> {
    const q = query.q || undefined;
    const [rows, counts, all] = await Promise.all([
      this.repository.findAppeals({ status: query.status, q }),
      this.repository.countAppealsByStatus(q),
      this.repository.findAppeals({}),
    ]);
    const progress = await this.repository.findProgress([...rows, ...all].flatMap((request) => request.items.map((item) => item.id)));

    const appeals = rows.map((row) => ({ row, ...funding(row, progress) }));
    if (query.sort === 'MOST_NEEDED') appeals.sort((a, b) => b.target.minus(b.raised).comparedTo(a.target.minus(a.raised)));
    if (query.sort === 'NEARLY_FUNDED') appeals.sort((a, b) => share(b) - share(a));

    return {
      items: appeals.slice(query.offset, query.offset + query.limit).map(({ row }) => this.toAppeal(row, progress)),
      total: appeals.length,
      limit: query.limit,
      offset: query.offset,
      statusCounts: { OPEN: counts.get('OPEN') ?? 0, TARGET_MET: counts.get('TARGET_MET') ?? 0 },
      raised: all.reduce((sum, row) => sum.plus(funding(row, progress).raised), ZERO).toString(),
    };
  }

  async getAppeal(id: string): Promise<PublicAppealDto> {
    const row = await this.repository.findAppeal(id);
    if (!row) throw new NotFoundException('Appeal not found');
    const progress = await this.repository.findProgress(row.items.map((item) => item.id));
    return this.toAppeal(row, progress);
  }

  private toAppeal(row: PublicRequestView, progress: Map<string, ItemProgress>): PublicAppealDto {
    const { raised, target } = funding(row, progress);
    return { ...toRequestResponse.publicRequest(row, progress, this.storage.media), funding: { raised: raised.toString(), target: target.toString() } };
  }
}

// An appeal holds funds items only, all in one unit, so their amounts add up.
function funding(row: PublicRequestView, progress: Map<string, ItemProgress>) {
  let raised = ZERO;
  let target = ZERO;
  for (const item of row.items) {
    if (item.status === 'CLOSED') continue;
    target = target.plus(item.targetQuantity);
    raised = raised.plus(progress.get(item.id)?.completed ?? ZERO);
  }
  return { raised, target };
}

function share({ raised, target }: { raised: Prisma.Decimal; target: Prisma.Decimal }): number {
  return target.isZero() ? 0 : Math.min(1, raised.div(target).toNumber());
}
