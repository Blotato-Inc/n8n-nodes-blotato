import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { locatorId } from './Accounts';

type Context = ILoadOptionsFunctions | IExecuteFunctions | IPollFunctions;

type Resource = 'conversation' | 'message' | 'comment';

// Account and conversation lookups accept only one platform. Both selected means no restriction.
export function inboxPlatform(ctx: ILoadOptionsFunctions, resource: 'message' | 'comment') {
	const selected = ctx.getNodeParameter(`${resource}Filters.platforms`, []);
	return Array.isArray(selected) && selected.length === 1 ? selected[0] : '';
}

async function read(ctx: Context, resource: Resource, id?: string, qs?: IDataObject) {
	const { server } = await ctx.getCredentials('blotatoApi');
	try {
		return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'GET',
			url: server + '/v2/' + resource + 's' + (id ? '/' + encodeURIComponent(id) : ''),
			qs,
			arrayFormat: 'repeat',
			json: true,
		});
	} catch (error) {
		const data = error.response?.data ?? error.cause?.response?.data ?? error;
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check messaging permissions and reconnect your Instagram account or Facebook Page in Blotato.',
			404:
				resource === 'message'
					? 'Check the conversation or use a message ID from Message → Get Many.'
					: id
						? 'Choose a conversation from Conversation → Get Many for this credential.'
						: 'Check the connected account in Blotato.',
			422: 'Check the platform and connected account filters.',
			429: 'Wait before retrying or reduce the number of requests.',
		};
		if (resource === 'comment') {
			hints[403] =
				'Check comment permissions and reconnect your Instagram account or Facebook Page in Blotato.';
			hints[404] = id
				? 'Use a Blotato comment ID from Comment → Get Many. Comments are retained for up to 45 days.'
				: 'Check the account, post and parent comment IDs.';
			hints[422] = 'Check the platform, account, post, parent comment and date filters.';
		}
		const message = [data.message || error.message, data.action || hints[status]]
			.filter(Boolean)
			.join(' ');
		throw new NodeOperationError(ctx.getNode(), message || 'Unable to read the Blotato inbox.');
	}
}

function validItem(resource: Resource, row: IDataObject) {
	if (typeof row?.id !== 'string' || !row.id) return false;
	if (resource === 'conversation') return Array.isArray(row.participants);
	return (
		typeof row.text === 'string' &&
		typeof row.createdAt === 'string' &&
		(resource === 'comment'
			? typeof row.isAuthor === 'boolean' &&
				(row.platform === 'instagram' || row.platform === 'facebook')
			: row.direction === 'incoming' || row.direction === 'outgoing')
	);
}

export async function inboxPage(ctx: Context, resource: Resource, qs: IDataObject) {
	const result = await read(ctx, resource, undefined, qs);
	if (
		!Array.isArray(result?.items) ||
		result.items.some((row: IDataObject) => !validItem(resource, row)) ||
		(result.cursor != null && typeof result.cursor !== 'string')
	) {
		throw new NodeOperationError(ctx.getNode(), `Blotato returned an invalid ${resource} list.`);
	}
	return result;
}

async function list(ctx: IExecuteFunctions, resource: Resource, index: number) {
	const all = ctx.getNodeParameter('returnAll', index, false);
	const limit = all ? Infinity : Number(ctx.getNodeParameter('limit', index, 50));
	if (!all && (!Number.isSafeInteger(limit) || limit < 1))
		throw new Error('Enter a positive whole number for Limit.');
	const filters = ctx.getNodeParameter(`${resource}Filters`, index, {}) as IDataObject;
	const qs: IDataObject = {};
	if (resource === 'message' || resource === 'comment') {
		if (resource === 'message' && filters.conversationId !== undefined) {
			const id = locatorId(filters.conversationId);
			if (!id) throw new Error('Choose a conversation or remove the Conversation filter.');
			qs.conversationId = id;
		}
		const platforms = filters.platforms ?? [];
		if (!Array.isArray(platforms) || platforms.some((p) => p !== 'instagram' && p !== 'facebook'))
			throw new Error(`Choose Instagram or Facebook for ${resource}s.`);
		if (platforms.length) qs.platform = [...new Set(platforms)];
	} else if (filters.platform && filters.platform !== 'all') {
		if (filters.platform !== 'instagram' && filters.platform !== 'facebook')
			throw new Error('Choose Instagram or Facebook for conversations.');
		qs.platform = filters.platform;
	}
	if (resource === 'comment') {
		for (const [key, label] of [
			['postId', 'Post'],
			['parentCommentId', 'Parent Comment'],
		]) {
			if (filters[key] === undefined) continue;
			const id = locatorId(filters[key]);
			if (!id) throw new Error(`Choose a value or remove the ${label} filter.`);
			qs[key] = id;
		}
		for (const key of ['since', 'until']) {
			if (filters[key] === undefined) continue;
			const date = Date.parse(String(filters[key]));
			if (!Number.isFinite(date)) throw new Error('Choose valid dates for Since and Until.');
			qs[key] = new Date(date).toISOString();
		}
		if (qs.since && qs.until && qs.since > qs.until)
			throw new Error('Choose dates with Since at or before Until.');
	}
	if (filters.accountId !== undefined) {
		const accountId = locatorId(filters.accountId);
		if (!accountId) throw new Error('Choose a connected account or remove the Account filter.');
		qs.accountId = accountId;
	}
	const results: IDataObject[] = [];
	const seen = new Set<string>();
	while (results.length < limit) {
		const { items, cursor } = await inboxPage(ctx, resource, {
			...qs,
			limit: Math.min(250, limit - results.length),
		});
		results.push(...items.slice(0, limit - results.length));
		if (!cursor || results.length >= limit) break;
		if (seen.has(cursor))
			throw new Error(`Blotato returned a repeated ${resource} cursor. Try a smaller limit.`);
		seen.add(cursor);
		qs.cursor = cursor;
	}
	return results;
}

export async function inboxItem(
	ctx: IExecuteFunctions,
	resource: Resource,
	id: string,
): Promise<IDataObject> {
	if (!id || id === '.' || id === '..')
		throw new Error(`Select a ${resource} or enter a Blotato ${resource} ID.`);
	const result = await read(ctx, resource, id);
	if (result?.id !== id || !validItem(resource, result))
		throw new Error(`Blotato did not return the requested ${resource}.`);
	return result;
}

export async function executeInboxRead(
	this: IExecuteFunctions,
	resource: Resource,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	try {
		if (operation === 'getAll') return await list(this, resource, index);
		if (operation !== 'get') throw new Error(`Choose a valid ${resource} operation.`);
		const id = locatorId(this.getNodeParameter(`${resource}Id`, index, ''));
		return [await inboxItem(this, resource, id)];
	} catch (error) {
		if (this.continueOnFail()) return [{ error: error.message }];
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
