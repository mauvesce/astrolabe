import type { PageServerLoad } from './$types';
import { loadWorkspace } from '$lib/server/workspace/fs-store';
import { readUiState } from '$lib/server/workspace/state-store';

export const load: PageServerLoad = async () => {
	const workspace = await loadWorkspace();
	const uiState = workspace.settings.dataDir ? await readUiState(workspace.settings.dataDir) : {};
	return {
		workspace,
		uiState
	};
};
