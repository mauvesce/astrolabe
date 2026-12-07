import type { PageServerLoad } from './$types';
import { loadWorkspace } from '$lib/server/workspace/fs-store';

export const load: PageServerLoad = async () => {
	const workspace = await loadWorkspace();
	return {
		workspace
	};
};
