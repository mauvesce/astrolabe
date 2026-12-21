import * as i18n from '$lib/paraglide/messages';
import type { ProtocolType } from '$lib/types/workspace';
import type { ProtocolAdapter } from '../drivers/types';
import { RestProtocolAdapter } from './rest';
import { SoapProtocolAdapter } from './soap';

const adapters = new Map<ProtocolType, ProtocolAdapter>();

export function registerProtocolAdapter(adapter: ProtocolAdapter): void {
	adapters.set(adapter.protocol, adapter);
}

export function getProtocolAdapter(protocol: ProtocolType): ProtocolAdapter {
	const adapter = adapters.get(protocol);
	if (!adapter) {
		throw new Error(i18n.srv_proto_no_adapter({ protocol }));
	}
	return adapter;
}

export function listSupportedProtocols(): ProtocolType[] {
	return Array.from(adapters.keys());
}

registerProtocolAdapter(new RestProtocolAdapter());
registerProtocolAdapter(new SoapProtocolAdapter());
