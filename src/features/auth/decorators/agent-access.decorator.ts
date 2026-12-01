import { SetMetadata } from '@nestjs/common';

/** Routes only the agents service may call, with "Authorization: Service <AGENT_SERVICE_TOKEN>" (2026-12-01). */
export const AGENT_SERVICE_KEY = 'agentServiceOnly';
export const AgentServiceOnly = () => SetMetadata(AGENT_SERVICE_KEY, true);

/**
 * Writes a delegated token may make without a confirmed action: the copilot's own bookkeeping (preparing an
 * action card, posting its reply, attaching a recommendation it made in chat). Never a change to aid data.
 */
export const COPILOT_WRITABLE_KEY = 'copilotWritable';
export const CopilotWritable = () => SetMetadata(COPILOT_WRITABLE_KEY, true);

/** Routes a delegated token may never call, even with an action: confirming or cancelling the user's own cards. */
export const USER_ONLY_KEY = 'userOnly';
export const UserOnly = () => SetMetadata(USER_ONLY_KEY, true);
