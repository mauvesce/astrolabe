import fs from 'node:fs';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as {
	version?: string;
};
const appVersion = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';

/**
 * Ensures SvelteKit's client fetcher wrapper does not throw when embedded in
 * sandboxed iframes where `window.fetch` is defined as a getter-only or
 * non-writable property.
 */
function safeSvelteKitFetchPlugin(): Plugin {
	return {
		name: 'safe-sveltekit-fetch-patch',
		enforce: 'pre',
		transform(code, id) {
			if (!id.replace(/\\/g, '/').includes('@sveltejs/kit/src/runtime/client/fetcher.js')) {
				return null;
			}
			const helper = `function __setFetch(fn) {
	try {
		window.fetch = fn;
	} catch {
		try {
			const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
			if (!desc || desc.configurable) {
				Object.defineProperty(window, 'fetch', {
					value: fn,
					writable: true,
					configurable: true
				});
			}
		} catch {
			// window.fetch is non-configurable in this host environment
		}
	}
}
`;
			let out = code.replace('let loading = 0;', `${helper}\nlet loading = 0;`);
			out = out.replace(
				/window\.fetch\s*=\s*\(input,\s*init\)\s*=>\s*\{/g,
				'__setFetch((input, init) => {'
			);
			out = out.replace(
				/return native_fetch\(input, init\);\r?\n\t\};/g,
				'return native_fetch.call(window, input, init);\n\t});'
			);
			out = out.replace(
				/new Error\(\)\.stack\s*\)/g,
				"(new Error().stack || ''))"
			);
			out = out.replace(
				/\(\s*\/\*\* @type \{string\} \*\/ \(new Error\(\)\.stack\)\)\.split\('\\n'\)/g,
				"(new Error().stack || '').split('\\n')"
			);
			return { code: out, map: null };
		}
	};
}

export default defineConfig({
	define: {
		__APP_VERSION__: JSON.stringify(appVersion)
	},
	plugins: [
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			strategy: ['cookie', 'localStorage', 'baseLocale']
		}),
		safeSvelteKitFetchPlugin(),
		sveltekit({
			preprocess: vitePreprocess(),
			adapter: adapter({
				out: 'build'
			}),
			alias: {
				$lib: 'src/lib'
			}
		})
	],
	server: {
		hmr: process.env.DISABLE_HMR !== 'true',
		watch: process.env.DISABLE_HMR === 'true' ? null : {}
	}
});
