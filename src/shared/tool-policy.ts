import { googleCapabilities } from './connectors.js';
export type ToolEffect = 'read' | 'write' | 'external' | 'execute';
const effects: Record<string, ToolEffect> = {
  project_list_files: 'read',
  project_read_file: 'read',
  project_search: 'read',
  project_git: 'read',
  project_create_file: 'write',
  project_edit_file: 'write',
  project_delete_file: 'write',
  project_run_command: 'execute',
  search_web: 'read',
  read_public_page: 'read',
  search_dot_knowledge: 'read',
  request_task_approval: 'read',
  copilotkit_load_skill: 'read',
  copilotkit_read_skill_file: 'read',
  list_authorized_spaces: 'read',
  list_space_pages: 'read',
  read_space_page: 'read',
  review_space_page: 'write',
  create_space_page: 'write',
  edit_space_page: 'write',
  computer_read: 'read',
  computer_snapshot: 'read',
  computer_screenshot: 'read',
  computer_files_list: 'read',
  computer_files_read: 'read',
  computer_navigate: 'read',
  computer_scroll: 'read',
  computer_files_write: 'write',
  computer_click: 'external',
  computer_type: 'external',
  computer_key: 'external',
  computer_exec: 'execute',
};
export function toolEffect(name: string): ToolEffect {
  return (
    effects[name] ??
    googleCapabilities.find((c) => c.tool === name)?.effect ??
    'external'
  );
}
export function routineApprovalRequired(name: string) {
  return (
    !Object.hasOwn(effects, name) ||
    ['external', 'execute'].includes(toolEffect(name)) ||
    name === 'computer_files_write'
  );
}
export interface ApprovalAction {
  tool: string;
  input: unknown;
  effect: ToolEffect;
  connectorApprovalId?: string;
  preview?: import('./connectors.js').ActionPreview;
  accountName?: string;
}
