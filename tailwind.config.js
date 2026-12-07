/** @type {import('tailwindcss').Config} */
export default {
	content: ['./src/**/*.{html,js,svelte,ts}'],
	darkMode: ['selector', '[data-theme="dark"]'],
	theme: {
		extend: {
			colors: {
				canvas: 'var(--bg)',
				sheet: {
					DEFAULT: 'var(--sheet)',
					hover: 'var(--sheet-h)'
				},
				ink: {
					DEFAULT: 'var(--ink)',
					muted: 'var(--ink2)'
				},
				line: 'var(--line)',
				hover: 'var(--hover)',
				sel: 'var(--sel)',
				field: {
					DEFAULT: 'var(--field)',
					hover: 'var(--field-h)',
					line: 'var(--fline)'
				},
				acc: {
					DEFAULT: 'var(--acc)',
					hover: 'var(--acc-h)',
					ink: 'var(--acc-ink)',
					soft: 'var(--acc-soft)'
				},
				danger: 'var(--danger)',
				scrim: 'var(--scrim)',
				method: {
					get: 'var(--get)',
					post: 'var(--post)',
					put: 'var(--put)',
					delete: 'var(--delete)',
					soap: 'var(--soap)'
				},
				syntax: {
					key: 'var(--jk)',
					str: 'var(--js)',
					num: 'var(--jn)',
					bool: 'var(--jb)'
				}
			},
			boxShadow: {
				elev: 'var(--elev)',
				'elev-s': 'var(--elev-s)',
				pop: 'var(--pop)',
				'inset-line': 'inset 0 -1px var(--line)',
				'inset-top': 'inset 0 1px var(--line)',
				'inset-right': 'inset -1px 0 var(--line)',
				'inset-field': 'inset 0 0 0 1px var(--fline)',
				'inset-focus': 'inset 0 0 0 1.5px var(--acc), 0 0 0 3px var(--acc-soft)',
				'inset-focus-plain': 'inset 0 0 0 1.5px var(--acc)',
				'inset-tab': 'inset 0 -2px var(--ink)',
				'inset-pri': 'inset 0 0 0 1px rgb(0 0 0 / 0.12), 0 1px 2px rgb(52 84 240 / 0.3)'
			},
			borderRadius: {
				r1: 'var(--r1)',
				r2: 'var(--r2)',
				r3: 'var(--r3)',
				r4: 'var(--r4)'
			},
			fontFamily: {
				sans: ['var(--font-sans)'],
				mono: ['var(--font-mono)']
			},
			fontSize: {
				'base-ui': ['13.5px', '1.45'],
				'code-ui': ['12.5px', '1.55'],
				method: ['10.5px', '1.2']
			},
			width: {
				'api-select': '176px',
				'method-select': '92px',
				'cred-select': '190px',
				'scen-cred': '200px',
				'modal-nav': '176px',
				'modal-side': '232px',
				'ref-select': '34px',
				'modal-lg': '980px',
				'modal-sm': '560px',
				'modal-full': '1380px'
			},
			minWidth: {
				'api-select': '176px',
				'table-md': '640px',
				'table-lg': '760px'
			},
			maxWidth: {
				narrow: '560px',
				flow: '800px',
				'modal-lg': '980px',
				'modal-sm': '560px',
				'modal-full': '94vw'
			},
			height: {
				'modal-lg': '680px',
				'modal-full': '90vh'
			},
			maxHeight: {
				'modal-lg': '92vh',
				'modal-full': '92vh',
				'step-res': '520px'
			},
			minHeight: {
				'sheet-sm': '320px'
			},
			gridTemplateColumns: {
				explorer: '208px minmax(320px, 1fr) minmax(360px, 1.25fr)',
				'explorer-collapsed': '36px minmax(320px, 1fr) minmax(360px, 1.25fr)',
				sync: '220px minmax(210px, 280px) minmax(360px, 1fr)',
				'sync-collapsed': '36px minmax(210px, 280px) minmax(360px, 1fr)',
				split: '240px 1fr',
				'split-collapsed': '36px 1fr',
				'scenario-step': 'minmax(320px, 1fr) minmax(340px, 1.15fr)',
				'imp-dest': 'minmax(10rem, 1.2fr) minmax(8rem, 1fr) minmax(8rem, 1fr)',
				'row-c3': 'minmax(80px, 0.8fr) 1.4fr auto',
				'row-c4': '1fr 1.5fr auto auto',
				'row-step': 'minmax(80px, 0.7fr) 1.6fr auto',
				'row-map': '1fr 20px 1fr',
				'row-kv': '1fr 2fr'
			},
			transitionTimingFunction: {
				ui: 'cubic-bezier(0.2, 0, 0, 1)'
			}
		}
	},
	plugins: []
};
