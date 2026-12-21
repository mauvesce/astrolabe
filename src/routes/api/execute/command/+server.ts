import { json } from '@sveltejs/kit';
import * as i18n from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';
import { executeCommandScript } from '$lib/server/engines/command-runner';
import type { CommandStreamEvent } from '$lib/types/workspace';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { filename, args, stream } = (await request.json()) as {
			filename: string;
			args?: Record<string, unknown>;
			stream?: boolean;
		};

		if (stream) {
			const encoder = new TextEncoder();
			const abortController = new AbortController();
			const onRequestAbort = () => abortController.abort();
			if (request.signal.aborted) {
				abortController.abort();
			} else {
				request.signal.addEventListener('abort', onRequestAbort, { once: true });
			}

			let closed = false;
			const readable = new ReadableStream<Uint8Array>({
				async start(controller) {
					const send = (event: CommandStreamEvent) => {
						if (closed) return;
						try {
							controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
						} catch {
							closed = true;
							abortController.abort();
						}
					};

					try {
						const result = await executeCommandScript(filename, args ?? {}, {
							onEvent: send,
							signal: abortController.signal
						});
						send({ type: 'done', result });
					} catch (err) {
						send({
							type: 'error',
							error: err instanceof Error ? err.message : i18n.api_err_exec_cmd_failed()
						});
					} finally {
						request.signal.removeEventListener('abort', onRequestAbort);
						if (!closed) {
							closed = true;
							try {
								controller.close();
							} catch {
								// stream already closed
							}
						}
					}
				},
				cancel() {
					closed = true;
					request.signal.removeEventListener('abort', onRequestAbort);
					abortController.abort();
				}
			});

			return new Response(readable, {
				headers: {
					'Content-Type': 'application/x-ndjson; charset=utf-8',
					'Cache-Control': 'no-cache'
				}
			});
		}

		const result = await executeCommandScript(filename, args ?? {}, {
			signal: request.signal
		});
		return json(result);
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : i18n.api_err_exec_cmd_failed() },
			{ status: 400 }
		);
	}
};
