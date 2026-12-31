import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeProperties,
} from 'n8n-workflow';
import { accountField, locatorId } from './Accounts';
import { listControls } from './PostDescription';
import { inboxPage, inboxPlatform } from './InboxRead';

export const conversationField: INodeProperties = {
	displayName: 'Conversation',
	name: 'conversationId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a conversation',
			typeOptions: { searchListMethod: 'getConversations' },
		},
		{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. cnv_abc123' },
	],
	description: 'The Blotato conversation ID from Conversation → Get Many',
};

export const conversationProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['conversation'] } },
		default: 'getAll',
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get a conversation',
				description: 'Get the participants and details of a direct message conversation',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many conversations',
				description: 'List Instagram and Facebook conversations by most recent activity',
			},
		],
	},
	...listControls(['conversation']),
	{
		displayName: 'Filters',
		name: 'conversationFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['conversation'], operation: ['getAll'] } },
		options: [
			{
				displayName: 'Platform',
				name: 'platform',
				type: 'options',
				default: 'all',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Facebook', value: 'facebook' },
					{ name: 'Instagram', value: 'instagram' },
				],
			},
			{
				...accountField,
				required: false,
				typeOptions: { loadOptionsDependsOn: ['conversationFilters.platform'] },
				description: 'The connected Blotato account to filter by',
			},
		],
	},
	{
		...conversationField,
		required: true,
		displayOptions: { show: { resource: ['conversation'], operation: ['get'] } },
	},
];

type Conversation = {
	id: string;
	platform: string;
	participants: Array<{ name: string | null; username: string | null }>;
};
export async function getConversations(
	this: ILoadOptionsFunctions,
	_filter?: string,
	cursor?: string,
): Promise<INodeListSearchResult> {
	const qs: IDataObject = { limit: 50, ...(cursor && { cursor }) };
	if (this.getNodeParameter('resource', '') === 'message') {
		const platform = inboxPlatform(this, 'message');
		const accountId = locatorId(this.getNodeParameter('messageFilters.accountId', ''));
		if (platform) qs.platform = platform;
		if (accountId) qs.accountId = accountId;
	}
	const result = await inboxPage(this, 'conversation', qs);
	return {
		results: result.items.map(({ id, platform, participants }: Conversation) => {
			const labels = participants.map((p) => p.username || p.name).filter(Boolean);
			const network = platform === 'instagram' ? 'Instagram' : 'Facebook';
			return { name: [network, labels.join(', '), id].filter(Boolean).join(' · '), value: id };
		}),
		paginationToken: result.cursor,
	};
}
