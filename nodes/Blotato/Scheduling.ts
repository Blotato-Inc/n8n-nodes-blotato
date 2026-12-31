import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodeListSearchResult,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

const schedules = '/v2/schedules';
const slots = '/v2/schedule/slots';

async function request(
	ctx: IExecuteFunctions | ILoadOptionsFunctions,
	path: string,
	options: Omit<IHttpRequestOptions, 'url'> = {},
) {
	const { server } = await ctx.getCredentials('blotatoApi');
	return ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
		method: 'GET',
		json: true,
		url: server + path,
		...options,
	});
}

export async function getScheduledPosts(
	this: ILoadOptionsFunctions,
	_filter?: string,
	cursor?: string,
): Promise<INodeListSearchResult> {
	const page = await request(this, schedules, { qs: { limit: 50, ...(cursor && { cursor }) } });
	return {
		results: page.items.map(
			({
				id,
				scheduledAt,
				account,
				draft,
			}: {
				id: string;
				scheduledAt: string;
				account?: { name: string } | null;
				draft?: { content: { text: string } };
			}) => ({
				name: [scheduledAt, account?.name, draft?.content.text.slice(0, 60), id]
					.filter(Boolean)
					.join(' · '),
				value: id,
			}),
		),
		paginationToken: page.cursor,
	};
}

export async function getPostingSlots(this: ILoadOptionsFunctions): Promise<INodeListSearchResult> {
	const { items } = await request(this, slots);
	return {
		results: items.map(
			({ id, day, hour, minute }: { id: string; day: string; hour: number; minute: number }) => ({
				name:
					day +
					' ' +
					String(hour).padStart(2, '0') +
					':' +
					String(minute).padStart(2, '0') +
					' UTC · ' +
					id,
				value: id,
			}),
		),
	};
}

async function list(ctx: IExecuteFunctions, path: string, index: number): Promise<IDataObject[]> {
	const all = ctx.getNodeParameter('returnAll', index, false);
	const limit = all ? Infinity : Number(ctx.getNodeParameter('limit', index, 50));
	if (!all && (!Number.isSafeInteger(limit) || limit < 1))
		throw new Error('Enter a positive whole number for Limit.');
	if (path === slots) return (await request(ctx, slots)).items.slice(0, limit);
	const results: IDataObject[] = [];
	const seen = new Set<string>();
	let cursor: string | undefined;
	do {
		const qs = { limit: Math.min(50, limit - results.length), ...(cursor && { cursor }) };
		const page = await request(ctx, schedules, { qs });
		results.push(...page.items);
		cursor = page.cursor;
		if (!cursor || results.length >= limit) break;
		if (seen.has(cursor))
			throw new Error('Blotato returned a repeated schedule cursor. Try a smaller limit.');
		seen.add(cursor);
	} while (true);
	return results.slice(0, limit);
}

function readId(ctx: IExecuteFunctions, name: string, index: number) {
	const input = ctx.getNodeParameter(name, index) as string | { value: string };
	const id = String((typeof input === 'object' ? input?.value : input) ?? '').trim();
	if (!id || id === '.' || id === '..')
		throw new Error(
			name === 'slotId'
				? 'Select a schedule slot or enter its ID.'
				: 'Select a scheduled post or enter its schedule ID.',
		);
	return id;
}

async function scheduledPost(
	ctx: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	if (operation === 'getAll') return list(ctx, schedules, index);
	const id = readId(ctx, 'scheduleId', index);
	const path = schedules + '/' + encodeURIComponent(id);
	if (operation === 'get') return [(await request(ctx, path)).schedule];
	if (operation === 'cancel') {
		await request(ctx, path, { method: 'DELETE' });
		return [{ id, cancelled: true }];
	}
	if (operation !== 'update') throw new Error('Choose a valid scheduled post operation.');
	const change = ctx.getNodeParameter('change', index);
	const patch: IDataObject = {};
	if (change === 'time' || change === 'both') {
		const time = String(ctx.getNodeParameter('scheduledTime', index)).trim();
		const scheduledTime = /(Z|[+-]\d\d:\d\d)$/i.test(time) ? time : time + 'Z';
		if (!/^\d{4}-\d{2}-\d{2}T/.test(time) || !(Date.parse(scheduledTime) > Date.now()))
			throw new Error('Choose a valid scheduled time in the future.');
		patch.scheduledTime = scheduledTime;
	}
	if (change === 'content' || change === 'both') {
		const { text, mediaUrls } = ctx.getNodeParameter('contentChanges', index, {}) as {
			text?: string;
			mediaUrls?: string;
		};
		if (text === undefined && mediaUrls === undefined)
			throw new Error('Choose at least one content field to change.');
		// Blotato replaces the entire draft, including platform settings and thread replies.
		const { draft } = (await request(ctx, path)).schedule;
		if (!draft?.content || !draft.target || !draft.accountId)
			throw new Error('Cannot edit this post without its full draft. Check the connected account.');
		const content = { ...draft.content };
		if (text !== undefined) content.text = text;
		if (mediaUrls !== undefined)
			content.mediaUrls = mediaUrls
				.split(',')
				.map((url) => url.trim())
				.filter(Boolean);
		patch.draft = { ...draft, content };
	}
	if (!Object.keys(patch).length) throw new Error('Choose time, content or both.');
	await request(ctx, path, { method: 'PATCH', body: { patch } });
	// The update returns 204. Never suggest retrying a successful write if only the read failed.
	try {
		return [(await request(ctx, path)).schedule];
	} catch {
		return [
			{
				id,
				updated: true,
				warning:
					'Update succeeded. Use Get to check the latest post because the follow-up read failed.',
			},
		];
	}
}

type Target = { platform: string; accountId?: string; subaccountId?: string };

function target({ platform, accountId, subaccountId }: Target) {
	if (!platform) throw new Error('Select a platform for each target.');
	return {
		platform,
		accountId: accountId?.trim() || null,
		subaccountId: subaccountId?.trim() || null,
	};
}

async function postingSlot(
	ctx: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	if (operation === 'getAll') return list(ctx, slots, index);
	if (operation === 'nextAvailable') {
		const filters = ctx.getNodeParameter('filters', index, {}) as IDataObject;
		const body = target({
			...filters,
			platform: ctx.getNodeParameter('slotPlatform', index) as string,
		});
		return [(await request(ctx, slots + '/next-available', { method: 'POST', body })).slot];
	}
	if (operation === 'delete') {
		const id = readId(ctx, 'slotId', index);
		// Only DELETE uses the plural /schedules prefix.
		await request(ctx, schedules + '/slots/' + encodeURIComponent(id), { method: 'DELETE' });
		return [{ id, deleted: true }];
	}
	const targets = ctx.getNodeParameter('targets', index, {}) as { target?: Target[] };
	if (!targets.target?.length) throw new Error('Add at least one target for this slot.');
	const selectedTargets = targets.target.map(target);
	if (operation === 'replaceTargets') {
		const id = readId(ctx, 'slotId', index);
		await request(ctx, slots + '/' + encodeURIComponent(id), {
			method: 'PATCH',
			body: { patch: { selectedTargets } },
		});
		return [{ id, selectedTargets, updated: true }];
	}
	if (operation !== 'create') throw new Error('Choose a valid schedule slot operation.');
	const day = ctx.getNodeParameter('day', index);
	const hour = ctx.getNodeParameter('hour', index) as number;
	const minute = ctx.getNodeParameter('minute', index) as number;
	if (
		!Number.isInteger(hour) ||
		hour < 0 ||
		hour > 23 ||
		!Number.isInteger(minute) ||
		minute < 0 ||
		minute > 59
	)
		throw new Error('Use a UTC hour from 0 to 23 and a minute from 0 to 59.');
	const body = { slots: [{ day, hour, minute, selectedTargets }] };
	return (await request(ctx, slots, { method: 'POST', body })).items;
}

export async function executeScheduling(
	this: IExecuteFunctions,
	resource: 'scheduledPost' | 'postingSlot',
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	try {
		return await (resource === 'scheduledPost' ? scheduledPost : postingSlot)(
			this,
			operation,
			index,
		);
	} catch (error) {
		const data = error.response?.data ?? error.cause?.response?.data ?? error;
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		let hint = data.action;
		if (Number(data.code) === 20011)
			hint = 'Choose an earlier time within your plan’s scheduling window.';
		else if (!hint && status === 401) hint = 'Check the API key in your Blotato credential.';
		else if (!hint && status === 429)
			hint = 'Wait before retrying and reduce the number of requests per minute.';
		else if (!hint && status === 403)
			hint = 'Check the connected Blotato account and plan permissions.';
		else if (!hint && status === 404 && resource === 'scheduledPost')
			hint = 'Use the schedule ID of a future post from Get Many.';
		else if (!hint && status === 422 && operation === 'delete')
			hint = 'Check for upcoming posts using this slot before removing it.';
		else if (!hint && status === 400 && operation === 'nextAvailable')
			hint = 'Check that a weekly slot matches this platform and account.';
		const message = [data.message || error.message, hint].filter(Boolean).join(' ');
		if (this.continueOnFail()) return [{ error: message }];
		throw new NodeOperationError(this.getNode(), message, { itemIndex: index });
	}
}
