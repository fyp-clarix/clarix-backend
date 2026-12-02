import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { StorageService } from '../storage/storage.service.js';
import { amount } from './report.helpers.js';
import {
  LEADERBOARD_POINTS,
  type LeaderboardDto,
  type LeaderboardEntryDto,
  type LeaderboardQueryDto,
} from './dto/leaderboard.dto.js';
import {
  type LeaderboardFilter,
  LeaderboardRepository,
} from './leaderboard.repository.js';

type Contribution = LeaderboardEntryDto['recent'][number];
type Row = Omit<
  LeaderboardEntryDto,
  'rank' | 'points' | 'donated' | 'categories' | 'recent' | 'lastAt'
> & {
  donatedSum: Prisma.Decimal;
  all: Contribution[];
  categoryCounts: Map<string, { code: string; name: string; count: number }>;
};

const DAY = 24 * 60 * 60 * 1000;
const SINCE: Record<LeaderboardQueryDto['period'], number | null> = {
  all: null,
  year: 365 * DAY,
  '30d': 30 * DAY,
  '7d': 7 * DAY,
};

@Injectable()
export class LeaderboardService {
  constructor(
    private readonly repository: LeaderboardRepository,
    private readonly storage: StorageService,
  ) {}

  /** People's pictures are shown only to signed-in viewers (profile pictures never go on public pages). */
  async leaderboard(
    q: LeaderboardQueryDto,
    withPictures: boolean,
  ): Promise<LeaderboardDto> {
    const now = new Date();
    const since = SINCE[q.period];
    const filter: LeaderboardFilter = {
      category: q.category,
      eventId: q.eventId,
      since: since ? new Date(now.getTime() - since) : undefined,
    };
    const wantOrgs =
      q.scope !== 'people' && (q.kind === 'all' || q.kind === 'deliveries');
    const wantVolunteers =
      q.scope !== 'organizations' &&
      (q.kind === 'all' || q.kind === 'volunteering');
    const wantDonors =
      q.scope !== 'organizations' &&
      (q.kind === 'all' || q.kind === 'donations');

    const [missions, donations] = await Promise.all([
      wantOrgs || wantVolunteers
        ? this.repository.completedMissions(filter)
        : [],
      wantDonors ? this.repository.confirmedDonations(filter) : [],
    ]);

    const rows = new Map<string, Row>();
    const row = (
      kind: Row['kind'],
      id: string,
      name: string,
      pictureUrl: string | null,
    ): Row => {
      const key = `${kind}:${id}`;
      let r = rows.get(key);
      if (!r) {
        r = {
          kind,
          id,
          name,
          pictureUrl,
          deliveries: 0,
          volunteerMissions: 0,
          contributions: 0,
          donatedSum: new Prisma.Decimal(0),
          all: [],
          categoryCounts: new Map(),
        };
        rows.set(key, r);
      }
      return r;
    };
    const add = (r: Row, c: Contribution) => {
      r.contributions += 1;
      r.all.push(c);
      const cat = r.categoryCounts.get(c.category.code) ?? {
        ...c.category,
        count: 0,
      };
      cat.count += 1;
      r.categoryCounts.set(c.category.code, cat);
    };

    for (const m of missions) {
      const base = {
        itemDescription: m.item.description,
        requestTitle: m.item.request.title,
        eventTitle: m.item.request.event?.title ?? null,
        category: m.item.category,
        tokenAmount: null,
        at: m.completedAt!.toISOString(),
      };
      const org = m.contributorOrganization;
      if (
        wantOrgs &&
        org.verificationStatus === LeaderboardRepository.VERIFIED
      ) {
        const r = row(
          'ORGANIZATION',
          org.id,
          org.name,
          this.storage.mediaUrl(org.logoKey),
        );
        r.deliveries += 1;
        add(r, { ...base, type: 'DELIVERY' });
      }
      if (wantVolunteers) {
        for (const { membership } of m.mission?.volunteerAssignments ?? []) {
          const a = membership.account;
          const r = row(
            'PERSON',
            a.id,
            a.displayName,
            withPictures ? this.storage.mediaUrl(a.avatarKey) : null,
          );
          r.volunteerMissions += 1;
          add(r, { ...base, type: 'VOLUNTEER' });
        }
      }
    }
    for (const d of donations) {
      const a = d.donor;
      const r = row(
        'PERSON',
        a.id,
        a.displayName,
        withPictures ? this.storage.mediaUrl(a.avatarKey) : null,
      );
      r.donatedSum = r.donatedSum.plus(d.tokenAmount);
      add(r, {
        type: 'DONATION',
        itemDescription: d.item.description,
        requestTitle: d.item.request.title,
        eventTitle: d.item.request.event?.title ?? null,
        category: d.item.category,
        tokenAmount: amount(d.tokenAmount),
        at: d.confirmedAt!.toISOString(),
      });
    }

    const P = LEADERBOARD_POINTS;
    const scored = [...rows.values()].map((r) => {
      const all = r.all.sort((a, b) => b.at.localeCompare(a.at));
      const points =
        Math.round(
          (r.deliveries * P.delivery +
            r.volunteerMissions * P.volunteer +
            r.donatedSum.toNumber() * P.perUsdc) *
            100,
        ) / 100;
      return {
        kind: r.kind,
        id: r.id,
        name: r.name,
        pictureUrl: r.pictureUrl,
        points,
        deliveries: r.deliveries,
        volunteerMissions: r.volunteerMissions,
        donated: amount(r.donatedSum),
        contributions: r.contributions,
        categories: [...r.categoryCounts.values()].sort(
          (a, b) => b.count - a.count || a.name.localeCompare(b.name),
        ),
        recent: all.slice(0, 5),
        lastAt: all[0].at,
        donatedSum: r.donatedSum,
      };
    });
    const measure = (e: (typeof scored)[number]) =>
      q.sort === 'missions'
        ? e.deliveries + e.volunteerMissions
        : q.sort === 'donated'
          ? e.donatedSum.toNumber()
          : e.points;
    // Ties: the earlier latest contribution goes first (it got there first), then the name.
    scored.sort(
      (a, b) =>
        measure(b) - measure(a) ||
        a.lastAt.localeCompare(b.lastAt) ||
        a.name.localeCompare(b.name),
    );

    let rank = 0;
    const items: LeaderboardEntryDto[] = scored
      .slice(0, q.limit)
      .map((e, i) => {
        if (i === 0 || measure(e) !== measure(scored[i - 1])) rank = i + 1;
        const { donatedSum: _sum, ...entry } = e;
        return { rank, ...entry };
      });
    const donatedTotal = scored.reduce(
      (s, e) => s.plus(e.donatedSum),
      new Prisma.Decimal(0),
    );

    return {
      asOf: now.toISOString(),
      points: { ...P },
      participants: scored.length,
      totals: {
        points:
          Math.round(scored.reduce((s, e) => s + e.points, 0) * 100) / 100,
        deliveries: scored.reduce((s, e) => s + e.deliveries, 0),
        volunteerMissions: scored.reduce((s, e) => s + e.volunteerMissions, 0),
        donated: amount(donatedTotal),
      },
      items,
    };
  }
}
