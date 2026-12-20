import type { TransitionConfig } from 'svelte/transition';

function prefersReducedMotion(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Strong ease-out matching CSS `cubic-bezier(0.23, 1, 0.32, 1)`.
 * Instant initial response with smooth deceleration — never sluggish on start.
 */
export function easeOutStrong(t: number): number {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	let u = t;
	for (let i = 0; i < 5; i++) {
		const inv = 1 - u;
		const x = 3 * inv * inv * u * 0.23 + 3 * inv * u * u * 0.32 + u * u * u;
		const dx =
			3 * inv * inv * 0.23 + 6 * inv * u * (0.32 - 0.23) + 3 * u * u * (1 - 0.32);
		if (Math.abs(dx) < 1e-6) break;
		u = Math.min(1, Math.max(0, u - (x - t) / dx));
	}
	const inv = 1 - u;
	return 1 - inv * inv * inv;
}

/**
 * iOS / Vaul drawer curve matching CSS `cubic-bezier(0.32, 0.72, 0, 1)`.
 */
export function easeDrawer(t: number): number {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	let u = t;
	for (let i = 0; i < 5; i++) {
		const inv = 1 - u;
		const x = 3 * inv * inv * u * 0.32 + 3 * inv * u * u * 0.72 + u * u * u;
		const dx =
			3 * inv * inv * 0.32 + 6 * inv * u * (0.72 - 0.32) + 3 * u * u * (1 - 0.72);
		if (Math.abs(dx) < 1e-6) break;
		u = Math.min(1, Math.max(0, u - (x - t) / dx));
	}
	const inv = 1 - u;
	return 3 * inv * inv * u * 0.72 + 3 * inv * u * u + u * u * u;
}

/**
 * Critically damped, zero-bounce easing matching CSS `cubic-bezier(0.2, 0, 0, 1)`.
 * Retained for existing callers; prefer `easeOutStrong` for enter/exit UI transitions.
 */
export function easeCriticallyDamped(t: number): number {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	// Newton-Raphson solve for x(u) = t with P1x = 0.2, P2x = 0
	let u = t;
	for (let i = 0; i < 4; i++) {
		const inv = 1 - u;
		const x = 3 * inv * inv * u * 0.2 + u * u * u;
		const dx = 3 * inv * inv * 0.2 - 6 * inv * u * 0.2 + 3 * u * u;
		if (Math.abs(dx) < 1e-6) break;
		u = Math.min(1, Math.max(0, u - (x - t) / dx));
	}
	const inv = 1 - u;
	// P1y = 0, P2y = 1 => y(u) = 3(1-u)u^2 + u^3
	return 3 * inv * u * u + u * u * u;
}

export interface SubtleTransitionParams {
	duration?: number;
	y?: number;
	scale?: number;
	blur?: number;
}

/**
 * Interruptible enter/exit transition for modals, popovers, dropdowns, and notices.
 * Uses strong ease-out (`cubic-bezier(0.23, 1, 0.32, 1)`) with zero bounce.
 */
export function subtleShift(
	node: Element,
	{ duration = 120, y = 4, scale = 1, blur = 0 }: SubtleTransitionParams = {}
): TransitionConfig {
	if (duration <= 0) {
		return { duration: 0 };
	}

	const style = getComputedStyle(node);
	const baseOpacity = Number(style.opacity) || 1;

	if (prefersReducedMotion()) {
		return {
			duration: Math.min(duration, 110),
			easing: easeOutStrong,
			css: (t) => `opacity: ${(t * baseOpacity).toFixed(3)};`
		};
	}

	const baseTransform = style.transform === 'none' ? '' : style.transform;

	return {
		duration,
		easing: easeOutStrong,
		css: (t, u) => {
			const dy = u * y;
			const ds = 1 - u * (1 - scale);
			const db = u * blur;
			const transforms = [
				baseTransform,
				dy !== 0 ? `translateY(${dy.toFixed(2)}px)` : '',
				scale !== 1 ? `scale(${ds.toFixed(4)})` : ''
			]
				.filter(Boolean)
				.join(' ');
			const parts = [`opacity: ${(t * baseOpacity).toFixed(3)}`];
			if (transforms) parts.push(`transform: ${transforms}`);
			if (blur > 0) parts.push(`filter: blur(${db.toFixed(2)}px)`);
			return parts.join('; ');
		}
	};
}

export const DIALOG_IN: SubtleTransitionParams = { duration: 190, y: 6, scale: 0.965 };
export const DIALOG_OUT: SubtleTransitionParams = { duration: 135, y: 4, scale: 0.975 };
/** Keyboard-initiated command palettes run 100+/day — instant open/close with zero friction. */
export const PALETTE_IN: SubtleTransitionParams = { duration: 0 };
export const PALETTE_OUT: SubtleTransitionParams = { duration: 0 };
export const MENU_IN: SubtleTransitionParams = { duration: 110, y: 2, scale: 0.98 };
export const MENU_OUT: SubtleTransitionParams = { duration: 90, y: 1, scale: 0.98 };
export const PANEL_IN: SubtleTransitionParams = { duration: 110, y: 2, scale: 0.98 };
export const PANEL_OUT: SubtleTransitionParams = { duration: 90, y: 1, scale: 0.98 };
export const NOTICE_IN: SubtleTransitionParams = { duration: 120, y: 3 };
export const NOTICE_OUT: SubtleTransitionParams = { duration: 90, y: -3 };
