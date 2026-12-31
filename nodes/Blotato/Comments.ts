import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { accountField, locatorId } from './Accounts';
import { inboxPage } from './InboxRead';
import { listControls, publishedPostField } from './PostDescription';

const commentField: INodeProperties = {
	displayName: 'Comment',
	name: 'commentId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a comment',
			typeOptions: { searchListMethod: 'getComments' },
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'Blotato comment ID',
		},
	],
	description: 'Use the Blotato comment ID from Comment → Get Many',
};

const accountFilters = ['commentFilters.platforms', 'commentFilters.accountId.value'];

export const commentProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['comment'] } },
		default: 'getAll',
		options: [
			{
				name: 'Post',
				value: 'create',
				action: 'Post a comment',
				description: 'Post a public comment on an Instagram or Facebook Page post',
			},
			{
				name: 'Get',
				value: 'get',
				action: 'Get a comment',
				description: 'Get a comment or reply and its current status',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many comments',
				description: 'List Instagram and Facebook Page comments and replies, newest first',
			},
			{
				name: 'Reply',
				value: 'reply',
				action: 'Reply to a comment',
				description:
					'Reply publicly to a top-level comment. Audience replies count toward monthly active contacts.',
			},
		],
	},
	{
		...publishedPostField,
		required: true,
		displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
		description: 'Choose an Instagram or Facebook Page post or enter its Blotato published post ID',
	},
	{
		...commentField,
		displayName: 'Parent Comment',
		name: 'parentCommentId',
		required: true,
		displayOptions: { show: { resource: ['comment'], operation: ['reply'] } },
		description: 'Select a posted top-level comment or use its Blotato ID from Comment → Get Many',
	},
	{
		displayName: 'Text',
		name: 'commentText',
		type: 'string',
		default: '',
		required: true,
		typeOptions: { rows: 3 },
		displayOptions: { show: { resource: ['comment'], operation: ['create', 'reply'] } },
		description:
			'Instagram allows 2,200 characters and Facebook allows 8,000. Facebook replies must also fit within 8,000 UTF-8 bytes.',
	},
	{
		displayName: 'This comment will be public.',
		name: 'publicCommentNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
	},
	{
		displayName:
			'This reply is public. Replying to a new contact may add to your monthly active contact bill.',
		name: 'publicReplyNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['comment'], operation: ['reply'] } },
	},
	{
		displayName: 'Options',
		name: 'commentOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['comment'], operation: ['reply'] } },
		options: [
			{
				...publishedPostField,
				description:
					'Only needed if the parent comment has no post ID. Choose the post containing that comment.',
			},
		],
	},
	...listControls(['comment']),
	{
		...commentField,
		required: true,
		displayOptions: { show: { resource: ['comment'], operation: ['get'] } },
	},
	{
		displayName: 'Filters',
		name: 'commentFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['comment'], operation: ['getAll'] } },
		options: [
			{
				...accountField,
				required: false,
				typeOptions: { loadOptionsDependsOn: ['commentFilters.platforms'] },
				description: 'The connected Blotato account to filter by',
			},
			{
				...commentField,
				displayName: 'Parent Comment',
				name: 'parentCommentId',
				typeOptions: { loadOptionsDependsOn: [...accountFilters, 'commentFilters.postId.value'] },
				description: 'List direct replies to this top-level comment',
			},
			{
				displayName: 'Platforms',
				name: 'platforms',
				type: 'multiOptions',
				default: [],
				options: [
					{ name: 'Facebook', value: 'facebook' },
					{ name: 'Instagram', value: 'instagram' },
				],
			},
			{
				...publishedPostField,
				displayName: 'Post',
				name: 'postId',
				typeOptions: { loadOptionsDependsOn: accountFilters },
				description: 'Filter by the Blotato published post ID or post submission ID',
			},
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				description: 'Include comments created at or after this time',
			},
			{
				displayName: 'Until',
				name: 'until',
				type: 'dateTime',
				default: '',
				description: 'Include comments created at or before this time',
			},
		],
	},
];

export async function getComments(
	this: ILoadOptionsFunctions,
	_filter?: string,
	cursor?: string,
): Promise<INodeListSearchResult> {
	const operation = this.getNodeParameter('operation', '');
	const qs: IDataObject = { limit: 50, ...(cursor && { cursor }) };
	if (operation === 'getAll') {
		const platforms = this.getNodeParameter('commentFilters.platforms', []);
		if (Array.isArray(platforms) && platforms.length) qs.platform = platforms;
		for (const key of ['accountId', 'postId']) {
			const id = locatorId(this.getNodeParameter(`commentFilters.${key}`, ''));
			if (id) qs[key] = id;
		}
	}
	// A page of replies can precede the first selectable top-level comment.
	const seen = new Set<string>();
	if (cursor) seen.add(cursor);
	while (true) {
		const page = await inboxPage(this, 'comment', qs);
		const results = page.items
			.filter(
				(item: IDataObject) =>
					operation === 'get' ||
					(item.parentCommentId === null && (operation !== 'reply' || item.status === 'posted')),
			)
			.map((item: IDataObject) => ({
				name: [
					item.platform === 'instagram' ? 'Instagram' : 'Facebook',
					item.id,
					item.createdAt,
				].join(' · '),
				value: item.id,
			}));
		if (page.cursor && seen.has(page.cursor))
			throw new NodeOperationError(this.getNode(), 'Blotato returned a repeated comment cursor.');
		if (results.length || !page.cursor) return { results, paginationToken: page.cursor };
		seen.add(page.cursor);
		qs.cursor = page.cursor;
	}
}
