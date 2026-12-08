import { cubicOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

function prefersReducedMotion(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface SubtleTransitionParams {
	duration?: number;
	y?: number;
	scale?: number;
	blur?: number;
}

/**
 * Interruptible enter/exit transition for modals, popovers, dropdowns, and notices.
 * Uses ease-out for both enter and exit, with small fixed translateY (no full-height motion).
 */
export function subtleShift(
	node: Element,
	{ duration = 150, y = 6, scale = 1, blur = 0 }: SubtleTransitionParams = {}
): TransitionConfig {
	if (prefersReducedMotion()) {
		return { duration: 0 };
	}

	const style = getComputedStyle(node);
	const baseTransform = style.transform === 'none' ? '' : style.transform;
	const baseOpacity = Number(style.opacity) || 1;

	return {
		duration,
		easing: cubicOut,
		css: (t, u) => {
			const dy = u * y;
			const ds = 1 - u * (1 - scale);
			const db = u * blur;
			const transforms = [baseTransform, dy !== 0 ? `translateY(${dy.toFixed(2)}px)` : '', scale !== 1 ? `scale(${ds.toFixed(4)})` : '']
				.filter(Boolean)
				.join(' ');
			const parts = [`opacity: ${(t * baseOpacity).toFixed(3)}`];
			if (transforms) parts.push(`transform: ${transforms}`);
			if (blur > 0) parts.push(`filter: blur(${db.toFixed(2)}px)`);
			return parts.join('; ');
		}
	};
}

export const DIALOG_IN: SubtleTransitionParams = { duration: 180, y: 8, scale: 0.98 };
export const DIALOG_OUT: SubtleTransitionParams = { duration: 130, y: -10, scale: 0.99 };
export const PANEL_IN: SubtleTransitionParams = { duration: 140, y: 4, scale: 0.99 };
export const PANEL_OUT: SubtleTransitionParams = { duration: 110, y: -6 };
export const NOTICE_IN: SubtleTransitionParams = { duration: 160, y: 4 };
export const NOTICE_OUT: SubtleTransitionParams = { duration: 120, y: -6 };
