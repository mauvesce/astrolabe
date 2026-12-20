import type { PageServerLoad } from './$types';
import { loadWorkspace } from '$lib/server/workspace/fs-store';
import { readUiState } from '$lib/server/workspace/state-store';
import { getThemesDir, listAllThemes } from '$lib/server/workspace/themes';

export const load: PageServerLoad = async () => {
	const [workspace, themes] = await Promise.all([loadWorkspace(), listAllThemes()]);
	const uiState = workspace.settings.dataDir ? await readUiState(workspace.settings.dataDir) : {};
	return {
		workspace,
		uiState,
		themes,
		themesDir: getThemesDir()
	};
};
