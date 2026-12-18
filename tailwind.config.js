/** @type {import('tailwindcss').Config} */
export default {
	content: ['./src/**/*.{html,js,svelte,ts}'],
	darkMode: ['selector', '[data-theme="dark"]'],
	theme: {
		extend: {
			colors: {
				canvas: 'var(--canvas-bg)',
				'surface-float': 'var(--surface-float)',
				sidebar: 'var(--sidebar-bg)',
				panel: 'var(--surface-panel)',
				recessed: 'var(--recessed-bg)',
				table: {
					DEFAULT: 'var(--surface-table)',
					header: 'var(--surface-table-header)'
				},
				'tab-active': 'var(--surface-tab-active)',
				'seg-active': 'var(--surface-seg-active)',
				elevated: 'var(--surface-elevated)',
				overlay: 'var(--surface-overlay)',
				sheet: {
					DEFAULT: 'var(--sheet)',
					hover: 'var(--sheet-h)'
				},
				ink: {
					strong: 'var(--ink-strong)',
					DEFAULT: 'var(--ink-primary)',
					muted: 'var(--ink-secondary)',
					subtle: 'var(--ink-muted)',
					faint: 'var(--ink-faint)'
				},
				line: {
					DEFAULT: 'var(--border-hairline)',
					subtle: 'var(--border-subtle)',
					interactive: 'var(--border-interactive)',
					focus: 'var(--border-focus)',
					overlay: 'var(--border-overlay)',
					'tab-active': 'var(--border-tab-active)',
					'seg-active': 'var(--border-seg-active)'
				},
				hover: 'var(--surface-hover)',
				sel: 'var(--surface-active)',
				field: {
					DEFAULT: 'var(--recessed-bg)',
					hover: 'var(--field-h)',
					line: 'var(--fline)'
				},
				primary: {
					DEFAULT: 'var(--primary-bg)',
					hover: 'var(--primary-hover)',
					ink: 'var(--primary-ink)'
				},
				acc: {
					DEFAULT: 'var(--accent-mint)',
					hover: 'var(--accent-mint-hover)',
					ink: 'var(--accent-mint-ink)',
					soft: 'var(--accent-mint-soft)',
					border: 'var(--accent-mint-border)'
				},
				warn: {
					DEFAULT: 'var(--warn)',
					ink: 'var(--warn-ink)',
					soft: 'var(--warn-soft)',
					border: 'var(--warn-border)'
				},
				info: {
					DEFAULT: 'var(--info)',
					ink: 'var(--info-ink)',
					soft: 'var(--info-soft)',
					border: 'var(--info-border)'
				},
				danger: {
					DEFAULT: 'var(--danger)',
					strong: 'var(--danger-strong)',
					soft: 'var(--danger-soft)',
					border: 'var(--danger-border)'
				},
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
				'inset-line': 'inset 0 -1px var(--border-hairline)',
				'inset-top': 'inset 0 1px var(--border-hairline)',
				'inset-right': 'inset -1px 0 var(--border-hairline)',
				'inset-left': 'inset 1px 0 var(--border-hairline)',
				'inset-field': 'inset 0 0 0 1px var(--border-subtle)',
				'inset-focus': 'inset 0 0 0 1px var(--border-focus), 0 0 0 2px rgba(255, 255, 255, 0.08)',
				'inset-focus-plain': 'inset 0 0 0 1px var(--border-focus)',
				'inset-tab': 'inset 0 -2px var(--ink-strong)',
				'inset-pri': 'none'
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
				'base-ui': ['13px', '1.45'],
				'code-ui': ['12.5px', '1.55'],
				method: ['11px', '1.2']
			},
			width: {
				'api-select': '176px',
				'method-select': '92px',
				'cred-select': '190px',
				'scen-cred': '200px',
				'modal-nav': '184px',
				'modal-side': '240px',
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
				explorer: '240px minmax(320px, 1fr) minmax(360px, 1.25fr)',
				'explorer-collapsed': '44px minmax(320px, 1fr) minmax(360px, 1.25fr)',
				sync: '240px minmax(220px, 280px) minmax(360px, 1fr)',
				'sync-collapsed': '44px minmax(220px, 280px) minmax(360px, 1fr)',
				split: '248px 1fr',
				'split-collapsed': '44px 1fr',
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
