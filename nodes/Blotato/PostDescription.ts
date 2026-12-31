import type { INodeProperties } from 'n8n-workflow';

export const postPlatforms = [
	{ name: 'Bluesky', value: 'bluesky' },
	{ name: 'Discord', value: 'discord' },
	{ name: 'Facebook', value: 'facebook' },
	{ name: 'Google Business', value: 'googlebusiness' },
	{ name: 'Instagram', value: 'instagram' },
	{ name: 'LinkedIn', value: 'linkedin' },
	{ name: 'Other', value: 'other' },
	{ name: 'Pinterest', value: 'pinterest' },
	{ name: 'Slack', value: 'slack' },
	{ name: 'Telegram', value: 'telegram' },
	{ name: 'Threads', value: 'threads' },
	{ name: 'TikTok', value: 'tiktok' },
	{ name: 'Twitter', value: 'twitter' },
	{ name: 'YouTube', value: 'youtube' },
];

export function listControls(resources: string[], operations = ['getAll']): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			displayOptions: { show: { resource: resources, operation: operations } },
			description: 'Whether to return all results or only up to a given limit',
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			default: 50,
			typeOptions: { minValue: 1 },
			displayOptions: {
				show: {
					resource: resources,
					operation: operations,
					returnAll: [false],
				},
			},
			description: 'Max number of results to return',
		},
	];
}

const history = { resource: ['post'], operation: ['getAll'] };
const published = { resource: ['publishedPost'], operation: ['getAll'] };

export const publishedPostField: INodeProperties = {
	displayName: 'Published Post',
	name: 'publishedPostId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	description:
		'Use the ID from Published Post → Get Many. Create returns a separate submission ID for Get Status.',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a published post',
			typeOptions: { searchListMethod: 'getPublishedPosts', searchable: true },
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 12345',
		},
	],
};

export const postReadProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		default: 'getAll',
		displayOptions: { show: { resource: ['publishedPost'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get a published post',
				description:
					'Get a published post by ID, including its original publish request when available',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many published posts',
				description: 'Search published posts and return available metrics',
			},
		],
	},
	...listControls(['post', 'publishedPost']),
	{
		...publishedPostField,
		required: true,
		displayOptions: { show: { resource: ['publishedPost'], operation: ['get'] } },
	},
	{
		displayName: 'Filters',
		name: 'postFilters',
		type: 'collection',
		default: {},
		placeholder: 'Add Filter',
		displayOptions: { show: history },
		options: [
			{
				displayName: 'Platform',
				name: 'platform',
				type: 'multiOptions',
				options: postPlatforms,
				default: [],
			},
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				description: 'Include posts at or after this time. Defaults to seven days ago.',
			},
			{
				displayName: 'Source',
				name: 'source',
				type: 'options',
				default: 'blotato',
				options: [
					{ name: 'Blotato Only', value: 'blotato' },
					{ name: 'Include Imported Posts', value: 'all' },
				],
				description: 'Which published posts to include',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'multiOptions',
				default: [],
				options: [
					{ name: 'Failed', value: 'failed' },
					{ name: 'Published', value: 'published' },
					{ name: 'Scheduled', value: 'scheduled' },
				],
			},
			{
				displayName: 'Until',
				name: 'until',
				type: 'dateTime',
				default: '',
				description: 'Include posts at or before this time. Defaults to seven days from now.',
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'publishedFilters',
		type: 'collection',
		default: {},
		placeholder: 'Add Filter',
		displayOptions: { show: published },
		options: [
			{
				displayName: 'Account ID',
				name: 'accountId',
				type: 'string',
				default: '',
				description: 'Blotato social account ID',
			},
			{
				displayName: 'Platform',
				name: 'platform',
				type: 'options',
				options: [{ name: 'All Platforms', value: '' }, ...postPlatforms],
				default: '',
			},
			{ displayName: 'Search Text', name: 'query', type: 'string', default: '' },
			{
				displayName: 'Sort By',
				name: 'sortBy',
				type: 'options',
				default: 'newest',
				options: [
					{ name: 'Newest First', value: 'newest' },
					{ name: 'Oldest First', value: 'oldest' },
				],
			},
		],
	},
];
