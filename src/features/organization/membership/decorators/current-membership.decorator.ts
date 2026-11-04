import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ActiveMembership, OrgRequest } from '../membership.types.js';

export const CurrentMembership = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ActiveMembership => {
    const { membership } = context.switchToHttp().getRequest<OrgRequest>();

    if (!membership) {
      throw new Error('CurrentMembership used on a route without @OrgRoles');
    }

    return membership;
  },
);
