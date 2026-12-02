import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import {
  type LeaderboardDto,
  type LeaderboardQueryDto,
  leaderboardQuerySchema,
  leaderboardSchema,
} from '../dto/leaderboard.dto.js';
import { LeaderboardService } from '../leaderboard.service.js';

// The contribution leaderboard (2026-12-02): organizations and people ranked by completed contributions. Names are
// public by the user's decision; people's pictures only on the signed-in route.

@Controller('public/leaderboard')
@Public()
export class PublicLeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({
    standardSchema: leaderboardSchema,
    description: "Ranked, best first; people's pictures are left out",
  })
  list(
    @Query({ schema: leaderboardQuerySchema }) query: LeaderboardQueryDto,
  ): Promise<LeaderboardDto> {
    return this.leaderboard.leaderboard(query, false);
  }
}

@Controller('leaderboard')
export class LeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  @Header('Cache-Control', 'private, max-age=60')
  @ApiOkResponse({
    standardSchema: leaderboardSchema,
    description: "Ranked, best first, with people's pictures",
  })
  list(
    @Query({ schema: leaderboardQuerySchema }) query: LeaderboardQueryDto,
  ): Promise<LeaderboardDto> {
    return this.leaderboard.leaderboard(query, true);
  }
}
