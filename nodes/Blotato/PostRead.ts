import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeListSearchResult,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { locatorId } from './Accounts';
import { inboxPlatform } from './InboxRead';

const publishedPath = '/v2/published-posts';

async function get(ctx: IExecuteFunctions | ILoadOptionsFunctions, path: string, qs?: IDataObject) {
	const { server } = await ctx.getCredentials('blotatoApi');
	return ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
		method: 'GET',
		url: server + path,
		json: true,
		qs,
		arrayFormat: 'repeat',
	});
}

export async function getPublishedPosts(
	this: ILoadOptionsFunctions,
	filter = '',
	token = '0',
): Promise<INodeListSearchResult> {
	let offset = Number(token);
	const query = filter.trim();
	const comments = this.getNodeParameter('resource', '') === 'comment';
	const scoped =
		this.getNodeParameter('event', '') === 'newComment' ||
		this.getNodeParameter('resource', '') === 'dmAutomation';
	let platform = '';
	let accountId = '';
	if (scoped) {
		platform = String(this.getNodeParameter('platform', ''));
		accountId = locatorId(this.getNodeParameter('accountId', ''));
	} else if (comments && this.getNodeParameter('operation', '') === 'getAll') {
		platform = inboxPlatform(this, 'comment');
		accountId = locatorId(this.getNodeParameter('commentFilters.accountId', ''));
	}
	while (true) {
		const { items, count } = await get(this, publishedPath, {
			...(platform && { platform }),
			...(accountId && { accountId }),
			limit: 20,
			offset,
			...(query && { query }),
		});
		offset += items.length;
		const results = items
			.filter((item: IDataObject) =>
				scoped
					? item.platform === platform
					: !comments || item.platform === 'instagram' || item.platform === 'facebook',
			)
			.map(
				({
					id,
					platform,
					content,
					createdAt,
				}: {
					id: string;
					platform: string;
					content: string;
					createdAt: string;
				}) => ({
					name: [platform, createdAt?.slice(0, 10), content?.replace(/\s+/g, ' ').slice(0, 60), id]
						.filter(Boolean)
						.join(' · '),
					value: id,
				}),
			);
		const more = items.length > 0 && offset < count;
		// Unsupported networks can fill the entire first page of the comment picker.
		if (results.length || !more)
			return { results, paginationToken: more ? String(offset) : undefined };
	}
}

function readFilters(ctx: IExecuteFunctions, index: number, published: boolean) {
	const filters = ctx.getNodeParameter(
		published ? 'publishedFilters' : 'postFilters',
		index,
		{},
	) as IDataObject;
	const qs: IDataObject = {};
	const fields = published
		? ['query', 'platform', 'accountId', 'sortBy']
		: ['status', 'platform', 'since', 'until', 'source'];
	for (const key of fields) {
		const value = filters[key];
		if (typeof value === 'string' && value.trim()) qs[key] = value.trim();
		else if (Array.isArray(value) && value.length) qs[key] = value;
	}
	if (!published) {
		const since = qs.since ? Date.parse(String(qs.since)) : -Infinity;
		const until = qs.until ? Date.parse(String(qs.until)) : Infinity;
		if (!(since <= until)) throw new Error('Choose valid dates with Since at or before Until.');
	}
	return qs;
}

async function listPosts(
	ctx: IExecuteFunctions,
	index: number,
	published: boolean,
): Promise<IDataObject[]> {
	const all = ctx.getNodeParameter('returnAll', index, false);
	const limit = all ? Infinity : Number(ctx.getNodeParameter('limit', index, 50));
	if (!all && (!Number.isSafeInteger(limit) || limit < 1))
		throw new Error('Enter a positive whole number for Limit.');
	const filters = readFilters(ctx, index, published);
	const results: IDataObject[] = [];
	const cursors = new Set<string>();
	let cursor: string | undefined;
	while (results.length < limit) {
		const page = await get(ctx, published ? publishedPath : '/v2/posts', {
			...filters,
			limit: Math.min(published ? 100 : 250, limit - results.length),
			...(published ? { offset: results.length } : cursor && { cursor }),
		});
		if (!Array.isArray(page.items)) throw new Error('Blotato returned an invalid post list.');
		results.push(...page.items);
		if (results.length >= limit) break;
		if (published) {
			if (!page.items.length || results.length >= page.count) break;
		} else {
			cursor = page.cursor;
			if (!cursor) break;
			if (cursors.has(cursor))
				throw new Error('Blotato returned a repeated post cursor. Try a smaller limit.');
			cursors.add(cursor);
		}
	}
	return results.slice(0, limit);
}

export async function getPublishedPost(ctx: IExecuteFunctions, id: string): Promise<IDataObject> {
	if (!id || id === '.' || id === '..')
		throw new Error('Select a published post or enter its published post ID.');
	const { publishedPost } = await get(ctx, publishedPath + '/' + encodeURIComponent(id));
	if (publishedPost?.id !== id)
		throw new Error('Blotato did not return the requested published post.');
	return publishedPost;
}

export async function executePostRead(
	this: IExecuteFunctions,
	resource: 'post' | 'publishedPost',
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	try {
		if (operation === 'getAll') return await listPosts(this, index, resource === 'publishedPost');
		if (operation !== 'get' || resource !== 'publishedPost')
			throw new Error('Choose a valid post operation.');
		const input = this.getNodeParameter('publishedPostId', index, '') as string | { value: string };
		const id = String((typeof input === 'object' ? input?.value : input) ?? '').trim();
		return [await getPublishedPost(this, id)];
	} catch (error) {
		const data = error.response?.data ?? error.cause?.response?.data ?? error;
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check the Blotato account and plan permissions.',
			404: 'Use a published post ID from Published Post → Get Many. Use Get Status for a submission ID.',
			429: 'Wait before retrying or reduce the number of requests.',
		};
		const message = [data.message || error.message, data.action || hints[status]]
			.filter(Boolean)
			.join(' ');
		if (this.continueOnFail()) return [{ error: message }];
		throw new NodeOperationError(this.getNode(), message, { itemIndex: index });
	}
}
