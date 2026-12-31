import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { locatorId } from './Accounts';
import { postPlatforms, publishedPostField } from './PostDescription';

const topPosts = { resource: ['analytics'], operation: ['topPosts'] };
const performanceByPlatform = { resource: ['analytics'], operation: ['performanceByPlatform'] };
const platforms = postPlatforms.filter(({ value }) =>
	[
		'bluesky',
		'facebook',
		'instagram',
		'pinterest',
		'threads',
		'tiktok',
		'twitter',
		'youtube',
	].includes(value),
);
const rankings = [
	{ name: 'Views', value: 'views_count' },
	{ name: 'Likes', value: 'likes_count' },
	{ name: 'Comments', value: 'comments_count' },
	{ name: 'Reach', value: 'reach_count' },
];

function publicationDates(range: string, event = 'published'): INodeProperties[] {
	return [
		{
			displayName: 'Since',
			name: 'since',
			type: 'dateTime',
			default: '',
			description: `Include posts ${event} at or after this time. Defaults to ${range} ago.`,
		},
		{
			displayName: 'Until',
			name: 'until',
			type: 'dateTime',
			default: '',
			description: `Include posts ${event} at or before this time. Defaults to now.`,
		},
	];
}

export const analyticsProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['analytics'] } },
		default: 'topPosts',
		options: [
			{
				name: 'Get Analytics Summary',
				value: 'getAnalyticsSummary',
				action: 'Get analytics summary',
				description:
					'Get publishing totals, failures and metrics for the selected period. Defaults to the last 30 days.',
			},
			{
				name: 'Get Post Analytics',
				value: 'getPostAnalytics',
				action: 'Get post analytics',
				description: 'Get the latest stored metrics and snapshot history for one published post',
			},
			{
				name: 'Performance by Platform',
				value: 'performanceByPlatform',
				action: 'List performance by platform',
				description:
					'Compare cumulative metrics for posts published in the selected period. Defaults to the last 24 hours.',
			},
			{
				name: 'Top Posts',
				value: 'topPosts',
				action: 'List top performing posts',
				description:
					'Rank published posts by their latest metrics. Defaults to posts from the last 30 days.',
			},
		],
	},
	{
		displayName: 'Ranked By',
		name: 'sortBy',
		type: 'options',
		default: 'views_count',
		options: rankings,
		displayOptions: { show: topPosts },
	},
	{
		displayName: 'Limit',
		name: 'topPostsLimit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 20,
		description: 'Maximum number of ranked posts to return, up to 100',
		displayOptions: { show: topPosts },
	},
	{
		displayName: 'Filters',
		name: 'analyticsFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: topPosts },
		options: [
			{
				displayName: 'Platform',
				name: 'platform',
				type: 'options',
				default: '',
				options: [{ name: 'All Platforms', value: '' }, ...platforms],
			},
			...publicationDates('30 days'),
		],
	},
	{
		displayName: 'Time Bucket',
		name: 'bucket',
		type: 'options',
		default: 'hour',
		displayOptions: {
			show: {
				resource: ['analytics'],
				operation: ['performanceByPlatform', 'getAnalyticsSummary'],
			},
		},
		options: [
			{ name: 'Hour', value: 'hour' },
			{ name: 'Day', value: 'day' },
		],
		description: 'Group posts by the UTC hour or day of publication or failure',
	},
	{
		displayName: 'Filters',
		name: 'platformFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: performanceByPlatform },
		options: publicationDates('24 hours'),
	},
	{
		displayName: 'Filters',
		name: 'summaryFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['analytics'], operation: ['getAnalyticsSummary'] } },
		options: publicationDates('30 days', 'published or failed'),
	},
	{
		...publishedPostField,
		required: true,
		description:
			'Use the published post ID from Top Posts or Published Post → Get Many. Create returns a separate submission ID.',
		displayOptions: { show: { resource: ['analytics'], operation: ['getPostAnalytics'] } },
	},
];

function topPostsQuery(ctx: IExecuteFunctions, index: number): IDataObject {
	const sortBy = ctx.getNodeParameter('sortBy', index, 'views_count');
	const limit = ctx.getNodeParameter('topPostsLimit', index, 20);
	const filters = ctx.getNodeParameter('analyticsFilters', index, {}) as IDataObject;
	if (typeof sortBy !== 'string' || !rankings.some((r) => r.value === sortBy))
		throw new Error('Choose Views, Likes, Comments or Reach for Ranked By.');
	if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
		throw new Error('Enter a whole number from 1 to 100 for Limit.');
	const qs: IDataObject = { sortBy, limit, ...dateQuery(filters) };
	const { platform } = filters;
	if (platform !== undefined && platform !== '') {
		if (!platforms.some((p) => p.value === platform))
			throw new Error('Choose a supported analytics platform.');
		qs.platform = platform;
	}
	return qs;
}

function bucketQuery(
	ctx: IExecuteFunctions,
	index: number,
	field: 'summaryFilters' | 'platformFilters',
): IDataObject {
	const bucket = ctx.getNodeParameter('bucket', index, 'hour');
	if (bucket !== 'hour' && bucket !== 'day') throw new Error('Choose Hour or Day for Time Bucket.');
	const filters = ctx.getNodeParameter(field, index, {}) as IDataObject;
	return { bucket, ...dateQuery(filters) };
}

function dateQuery(filters: IDataObject): IDataObject {
	if (!filters || typeof filters !== 'object' || Array.isArray(filters))
		throw new Error('Use Filters to select publication dates.');
	const qs: IDataObject = {};
	for (const key of ['since', 'until']) {
		const value = filters[key];
		if (value === undefined || value === '') continue;
		if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
			throw new Error('Choose valid dates for Since and Until.');
		qs[key] = new Date(value).toISOString();
	}
	if (qs.since && qs.until && qs.since > qs.until)
		throw new Error('Choose a Since date at or before Until.');
	return qs;
}

async function readAnalytics(ctx: IExecuteFunctions, path: string, qs?: IDataObject) {
	const { server } = await ctx.getCredentials('blotatoApi');
	try {
		return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'GET',
			url: server + path,
			qs,
			json: true,
		});
	} catch (error) {
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check that your Blotato account has permission to read analytics.',
			404: 'Check the published post ID, account and analytics access. Use the ID from Top Posts or Published Post → Get Many.',
			422:
				path !== '/v2/analytics'
					? 'Check Time Bucket, Since and Until.'
					: 'Check Ranked By, Limit and the selected analytics filters.',
			429: 'Blotato rate limit reached. Wait before retrying.',
		};
		throw new NodeOperationError(
			ctx.getNode(),
			hints[status] ?? 'Unable to read analytics from Blotato. Try again later.',
		);
	}
}

function validSnapshot(snapshot: IDataObject): boolean {
	return (
		typeof snapshot?.fetchedAt === 'string' &&
		!!snapshot.metrics &&
		typeof snapshot.metrics === 'object' &&
		!Array.isArray(snapshot.metrics)
	);
}

function topPost(row: IDataObject): IDataObject {
	const { id, content, postUrl, platform, createdAt, mediaUrls, latestMetrics, metricsHistory } =
		row ?? {};
	if (
		typeof id !== 'string' ||
		!id.trim() ||
		typeof content !== 'string' ||
		(postUrl !== null && typeof postUrl !== 'string') ||
		typeof platform !== 'string' ||
		typeof createdAt !== 'string' ||
		!Array.isArray(mediaUrls) ||
		(latestMetrics != null && !validSnapshot(latestMetrics as IDataObject)) ||
		!Array.isArray(metricsHistory) ||
		!metricsHistory.every(validSnapshot)
	)
		throw new Error('Blotato returned an invalid top post.');
	// A post awaiting its first snapshot has no latestMetrics. Preserve metric strings exactly.
	return {
		id,
		content,
		postUrl,
		platform,
		createdAt,
		mediaUrls,
		...(latestMetrics != null && { latestMetrics }),
		metricsHistory,
	};
}

function platformCounts(row: IDataObject): IDataObject {
	const { engagementsCount, likesCount, commentsCount, viewsCount } = row ?? {};
	if (
		typeof engagementsCount !== 'string' ||
		typeof likesCount !== 'string' ||
		typeof commentsCount !== 'string' ||
		(viewsCount !== null && typeof viewsCount !== 'string')
	)
		throw new Error('Blotato returned invalid platform metrics.');
	return { engagementsCount, likesCount, commentsCount, viewsCount };
}

function platformResult(row: IDataObject): IDataObject {
	const { platform, postsCount, buckets } = row ?? {};
	if (
		typeof platform !== 'string' ||
		!platform.trim() ||
		!isCount(postsCount) ||
		!Array.isArray(buckets)
	)
		throw new Error('Blotato returned invalid platform analytics.');
	return {
		platform,
		postsCount,
		...platformCounts(row),
		buckets: (buckets as IDataObject[]).map((bucket) => ({
			start: bucketStart(bucket),
			...platformCounts(bucket),
		})),
	};
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function publishingCounts(row: IDataObject) {
	const { publishedCount, failedCount } = row ?? {};
	if (!isCount(publishedCount) || !isCount(failedCount))
		throw new Error('Blotato returned invalid publishing counts.');
	return { publishedCount, failedCount };
}

function summaryMetrics(metrics: IDataObject | null) {
	if (metrics === null) return null;
	const { postsCount, viewsCount, likesCount, commentsCount } = metrics ?? {};
	if (
		!isCount(postsCount) ||
		typeof viewsCount !== 'string' ||
		typeof likesCount !== 'string' ||
		typeof commentsCount !== 'string'
	)
		throw new Error('Blotato returned invalid summary metrics.');
	return { postsCount, viewsCount, likesCount, commentsCount };
}

function analyticsSummary(data: IDataObject): IDataObject {
	const counts = publishingCounts(data);
	const { platforms, buckets, metrics } = data;
	if (!Array.isArray(platforms) || !Array.isArray(buckets))
		throw new Error('Blotato returned an invalid analytics summary.');
	return {
		...counts,
		metrics: summaryMetrics(metrics as IDataObject | null),
		platforms: (platforms as IDataObject[]).map((row) => {
			if (typeof row?.platform !== 'string' || !row.platform.trim())
				throw new Error('Blotato returned an invalid summary platform.');
			return { platform: row.platform, ...publishingCounts(row) };
		}),
		buckets: (buckets as IDataObject[]).map((row) => ({
			start: bucketStart(row),
			...publishingCounts(row),
		})),
	};
}

function bucketStart(row: IDataObject) {
	if (typeof row?.start !== 'string' || !Number.isFinite(Date.parse(row.start)))
		throw new Error('Blotato returned an invalid time bucket.');
	return row.start;
}

async function postAnalytics(ctx: IExecuteFunctions, index: number): Promise<IDataObject> {
	const id = locatorId(ctx.getNodeParameter('publishedPostId', index, ''));
	if (!id || id === '.' || id === '..') throw new Error('Choose a published post or enter its ID.');
	const data = await readAnalytics(ctx, '/v2/posts/' + encodeURIComponent(id) + '/analytics');
	const { publishedPostId, platform, lastFetchedAt, lastError, metrics, history } = data ?? {};
	if (
		publishedPostId !== id ||
		typeof platform !== 'string' ||
		!platform.trim() ||
		(lastFetchedAt !== null && typeof lastFetchedAt !== 'string') ||
		(lastError !== null && typeof lastError !== 'string') ||
		(metrics !== null && (!metrics || typeof metrics !== 'object' || Array.isArray(metrics))) ||
		!Array.isArray(history) ||
		!history.every(validSnapshot)
	)
		throw new Error('Blotato did not return valid analytics for the requested published post.');
	// Empty metrics indicate a stored snapshot. Null means no snapshot yet.
	return { publishedPostId, platform, lastFetchedAt, lastError, metrics, history };
}

export async function executeAnalytics(
	this: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	try {
		if (operation === 'getPostAnalytics') return [await postAnalytics(this, index)];
		if (operation === 'getAnalyticsSummary') {
			const data = await readAnalytics(
				this,
				'/v2/analytics/summary',
				bucketQuery(this, index, 'summaryFilters'),
			);
			return [analyticsSummary(data)];
		}
		if (operation !== 'topPosts' && operation !== 'performanceByPlatform')
			throw new Error('Choose a valid analytics operation.');
		const byPlatform = operation === 'performanceByPlatform';
		const response = byPlatform
			? await readAnalytics(
					this,
					'/v2/analytics/platforms',
					bucketQuery(this, index, 'platformFilters'),
				)
			: await readAnalytics(this, '/v2/analytics', topPostsQuery(this, index));
		if (!Array.isArray(response?.items))
			throw new Error('Blotato returned an invalid analytics list.');
		return response.items.map(byPlatform ? platformResult : topPost);
	} catch (error) {
		if (this.continueOnFail()) return [{ error: error.message }];
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
