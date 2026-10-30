import { SetMetadata } from "@nestjs/common";
import { PlatformRole } from "../../../generated/prisma/enums.js";

export const ROLES_KEY = 'roles';
export const Roles = (...roles: PlatformRole[]) => SetMetadata(ROLES_KEY, roles);
