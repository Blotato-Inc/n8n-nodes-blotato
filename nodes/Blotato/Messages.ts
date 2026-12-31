import type { ILoadOptionsFunctions, INodeListSearchResult, INodeProperties } from 'n8n-workflow';
import { accountField, facebookPageField } from './Accounts';
import { conversationField } from './Conversations';
import { inboxPage } from './InboxRead';
import { listControls } from './PostDescription';

const send = { resource: ['message'], operation: ['send'] };

function replySource(comment: boolean): INodeProperties {
	return {
		displayName: comment ? 'Comment' : 'Incoming Message',
		name: comment ? 'commentId' : 'incomingMessageId',
		type: 'resourceLocator',
		required: true,
		displayOptions: { show: { ...send, sendTo: [comment ? 'comment' : 'sender'] } },
		default: { mode: 'list', value: '' },
		typeOptions: { loadOptionsDependsOn: ['platform', 'accountId.value', 'facebookPageId.value'] },
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: comment ? 'Select a comment' : 'Select an incoming message',
				typeOptions: { searchListMethod: 'getReplySources' },
			},
			{
				displayName: 'By ID',
				name: 'id',
				type: 'string',
				placeholder: comment ? 'Blotato comment ID' : 'Blotato message ID',
			},
		],
		description: comment
			? 'Use the Blotato ID of a comment from another person'
			: 'Use an incoming message ID from Message → Get Many',
	};
}

const title: INodeProperties = {
	displayName: 'Title',
	name: 'title',
	type: 'string',
	default: '',
	description: 'Label shown to the recipient, up to 20 characters',
};
const payload: INodeProperties = {
	displayName: 'Payload',
	name: 'payload',
	type: 'string',
	default: '',
	description: 'Value returned when tapped, up to 1,000 characters',
};

export const messageProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['message'] } },
		default: 'getAll',
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get a message',
				description: 'Get a direct message and its delivery status',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many messages',
				description: 'List Instagram and Facebook direct messages, newest first',
			},
			{
				name: 'Send',
				value: 'send',
				action: 'Send a message',
				description:
					'Queue a direct message or private reply. New contacts count toward plan usage.',
			},
		],
	},
	...listControls(['message']),
	{
		displayName: 'Filters',
		name: 'messageFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['message'], operation: ['getAll'] } },
		options: [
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
				...accountField,
				required: false,
				typeOptions: { loadOptionsDependsOn: ['messageFilters.platforms'] },
				description: 'The connected Blotato account to filter by',
			},
			{
				...conversationField,
				typeOptions: {
					loadOptionsDependsOn: ['messageFilters.platforms', 'messageFilters.accountId.value'],
				},
			},
		],
	},
	{
		displayName: 'Message',
		name: 'messageId',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		displayOptions: { show: { resource: ['message'], operation: ['get'] } },
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: 'Select a message',
				typeOptions: { searchListMethod: 'getMessages' },
			},
			{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. msg_abc123' },
		],
		description: 'The Blotato message ID from Message → Get Many',
	},
	{
		displayName: 'Platform',
		name: 'platform',
		type: 'options',
		required: true,
		default: 'instagram',
		displayOptions: { show: send },
		options: [
			{ name: 'Facebook', value: 'facebook' },
			{ name: 'Instagram', value: 'instagram' },
		],
	},
	{
		...accountField,
		typeOptions: { loadOptionsDependsOn: ['platform'] },
		displayOptions: { show: send },
	},
	{
		...facebookPageField,
		typeOptions: { loadOptionsDependsOn: ['accountId.value'] },
		displayOptions: { show: { ...send, platform: ['facebook'] } },
	},
	{
		displayName: 'Send To',
		name: 'sendTo',
		type: 'options',
		default: 'sender',
		required: true,
		displayOptions: { show: send },
		options: [
			{ name: 'Comment Author (Private Reply)', value: 'comment' },
			{ name: 'Message Sender', value: 'sender' },
			{ name: 'Recipient ID', value: 'recipient' },
		],
	},
	replySource(false),
	replySource(true),
	{
		displayName: 'Recipient ID',
		name: 'recipientId',
		type: 'string',
		default: '',
		required: true,
		displayOptions: { show: { ...send, sendTo: ['recipient'] } },
		description:
			'Platform user ID of an existing contact. Use senderId for an incoming message or recipientId for an outgoing message.',
	},
	{
		displayName:
			'Standard replies must be within 24 hours of the last incoming message. A new contact may incur plan charges.',
		name: 'replyNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { ...send, sendTo: ['sender', 'recipient'] } },
	},
	{
		displayName:
			'Send one private reply per comment within 7 days. A new contact may incur plan charges.',
		name: 'commentReplyNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { ...send, sendTo: ['comment'] } },
	},
	{
		displayName: 'Text',
		name: 'messageText',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		required: true,
		displayOptions: { show: send },
		description:
			'Instagram API guidance is 1,000 UTF-8 bytes. Facebook allows 2,000 characters. With buttons, use up to 640 characters.',
	},
	{
		displayName: 'Options',
		name: 'messageOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: send },
		options: [
			{
				displayName: 'Buttons',
				name: 'buttons',
				type: 'fixedCollection',
				default: {},
				placeholder: 'Add Button',
				typeOptions: { multipleValues: true },
				description:
					'Up to 3 buttons instead of quick replies. Instagram displays buttons on mobile only.',
				options: [
					{
						name: 'button',
						displayName: 'Button',
						values: [
							{
								displayName: 'Type',
								name: 'type',
								type: 'options',
								default: 'web_url',
								options: [
									{ name: 'Open URL', value: 'web_url' },
									{ name: 'Postback', value: 'postback' },
								],
							},
							title,
							{
								displayName: 'URL',
								name: 'url',
								type: 'string',
								default: '',
								placeholder: 'https://example.com',
								displayOptions: { show: { type: ['web_url'] } },
							},
							{ ...payload, displayOptions: { show: { type: ['postback'] } } },
						],
					},
				],
			},
			{
				displayName: 'Quick Replies',
				name: 'quickReplies',
				type: 'fixedCollection',
				default: {},
				placeholder: 'Add Quick Reply',
				typeOptions: { multipleValues: true },
				description: 'Up to 13 reply choices instead of buttons',
				options: [{ name: 'reply', displayName: 'Quick Reply', values: [title, payload] }],
			},
			{
				displayName: 'Response Type',
				name: 'responseType',
				type: 'options',
				default: 'RESPONSE',
				displayOptions: { show: { '/sendTo': ['sender', 'recipient'] } },
				options: [
					{
						name: 'Message Tag',
						value: 'MESSAGE_TAG',
						description: 'Use only for an approved purpose permitted by the platform',
					},
					{ name: 'Response', value: 'RESPONSE' },
					{ name: 'Update', value: 'UPDATE' },
				],
			},
			{
				displayName: 'Tag',
				name: 'tag',
				type: 'string',
				default: '',
				displayOptions: {
					show: { responseType: ['MESSAGE_TAG'], '/sendTo': ['sender', 'recipient'] },
				},
				description:
					'Approved platform tag for this use case. Human agent tags cannot be used for automated replies.',
			},
		],
	},
];

type Message = { id: string; platform: string; direction: string; createdAt: string };

export async function getMessages(
	this: ILoadOptionsFunctions,
	_filter?: string,
	cursor?: string,
): Promise<INodeListSearchResult> {
	const result = await inboxPage(this, 'message', { limit: 50, ...(cursor && { cursor }) });
	return {
		results: result.items.map(({ id, platform, direction, createdAt }: Message) => {
			const network = platform === 'instagram' ? 'Instagram' : 'Facebook';
			return { name: [network, direction, createdAt, id].join(' · '), value: id };
		}),
		paginationToken: result.cursor,
	};
}
