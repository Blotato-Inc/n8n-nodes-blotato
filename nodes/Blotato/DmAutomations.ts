import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { accountField, facebookPageField, locatorId } from './Accounts';
import { setTriggerStatus, triggerStatusFields } from './DmAutomationTriggerStatus';
import { updateAutomation } from './DmAutomationUpdate';
import { createDraft } from './DmAutomationCreate';
import { listControls, publishedPostField } from './PostDescription';

const create = { resource: ['dmAutomation'], operation: ['create'] };
const comments = { ...create, dmTrigger: ['comment', 'both'] };
const matchModes = [
	{ name: 'Contains', value: 'contains', description: 'Match anywhere, even inside a word' },
	{ name: 'Is Exactly', value: 'exact' },
	{ name: 'Match All', value: 'all', description: 'Match every eligible event without keywords' },
	{ name: 'Starts or Ends With', value: 'starts_or_ends_with' },
];

function matchFields(kind: 'comment' | 'message'): INodeProperties[] {
	const show = { ...create, dmTrigger: [kind, 'both'] };
	const prefix = kind === 'comment' ? 'Comment' : 'DM';
	return [
		{
			displayName: prefix + ' Match',
			name: kind + 'Match',
			type: 'options',
			default: 'starts_or_ends_with',
			required: true,
			displayOptions: { show },
			options: matchModes,
		},
		{
			displayName: prefix + ' Keywords',
			name: kind + 'Keywords',
			type: 'string',
			default: '',
			required: true,
			typeOptions: { rows: 2 },
			placeholder: 'guide\ntemplate',
			description: 'One keyword or phrase per line. Any match qualifies.',
			displayOptions: { show, hide: { [kind + 'Match']: ['all'] } },
		},
	];
}

const message: INodeProperties = {
	displayName: 'Message',
	name: 'message',
	type: 'string',
	typeOptions: { rows: 3 },
	default: '',
	description: 'Up to 640 characters',
};
const buttonTitle: INodeProperties = {
	displayName: 'Button Label',
	name: 'buttonTitle',
	type: 'string',
	default: '',
	description: 'Up to 20 characters',
};
function step(name: string, displayName: string, values: INodeProperties[]): INodeProperties {
	return {
		name,
		displayName,
		type: 'fixedCollection',
		default: {},
		placeholder: displayName,
		options: [{ name: 'settings', displayName, values }],
	};
}
const variantsField: INodeProperties = {
	displayName: 'Reply Variants',
	name: 'replyVariants',
	type: 'fixedCollection',
	default: {},
	typeOptions: { multipleValues: true },
	placeholder: 'Add Reply',
	description: 'Add 3 to 6 public reply variants',
	options: [
		{
			displayName: 'Reply',
			name: 'reply',
			values: [
				{
					displayName: 'Text',
					name: 'text',
					type: 'string',
					default: '',
					typeOptions: { rows: 2 },
				},
			],
		},
	],
};
const optionFields: INodeProperties[] = [
	{
		displayName: 'Link Buttons',
		name: 'buttons',
		type: 'fixedCollection',
		default: {},
		placeholder: 'Add a Button',
		typeOptions: { multipleValues: true },
		description: 'Up to 3 link buttons. Instagram displays buttons on mobile only.',
		options: [
			{
				name: 'button',
				displayName: 'Link Button',
				values: [
					{ ...buttonTitle, name: 'title' },
					{
						displayName: 'Web URL',
						name: 'url',
						type: 'string',
						default: '',
						placeholder: 'https://example.com/guide',
					},
				],
			},
		],
	},
	{
		...message,
		displayName: 'Ask for an Email Address',
		name: 'emailGate',
		description: 'Ask for an email address before sending the main DM',
	},
	{
		...step('followGate', 'Ask for a Follow', [
			message,
			{ ...buttonTitle, default: "I'm following" },
		]),
		displayOptions: { show: { '/platform': ['instagram'] } },
	},
	{
		...step('followUp', 'Send a Follow-Up', [
			{
				displayName: 'Delay (Minutes)',
				name: 'delayMinutes',
				type: 'number',
				default: 60,
				typeOptions: { minValue: 1, maxValue: 1380 },
			},
			message,
		]),
		description: 'For comments, also select Send an Opening DM',
	},
	{
		...step('openingDm', 'Send an Opening DM', [message, { ...buttonTitle, default: 'SEND' }]),
		displayOptions: { show: { '/dmTrigger': ['comment', 'both'] } },
	},
	{
		...step('webhook', 'Call a Webhook', [
			{
				displayName: 'Method',
				name: 'method',
				type: 'options',
				default: 'POST',
				options: [
					{ name: 'DELETE', value: 'DELETE' },
					{ name: 'GET', value: 'GET' },
					{ name: 'PATCH', value: 'PATCH' },
					{ name: 'POST', value: 'POST' },
					{ name: 'PUT', value: 'PUT' },
				],
			},
			{
				displayName: 'URL',
				name: 'url',
				type: 'string',
				default: '',
				placeholder: 'https://example.com/callback',
				description:
					'Use a public endpoint without credentials. The URL is stored in the workflow.',
			},
		]),
		description:
			'Blotato calls this URL after sending the main DM. Methods other than GET send contact data.',
	},
];
const update = { resource: ['dmAutomation'], operation: ['update'] };
function triggerUpdate(comment: boolean): INodeProperties {
	const values: INodeProperties[] = [
		{
			displayName: 'Keywords',
			name: 'keywordMode',
			type: 'options',
			default: 'keep',
			options: [
				{ name: 'Keep Current', value: 'keep' },
				{ name: 'Match All', value: 'all' },
				{ name: 'Replace', value: 'replace' },
			],
		},
		{
			displayName: 'New Keywords',
			name: 'keywords',
			type: 'string',
			default: '',
			typeOptions: { rows: 2 },
			description: 'One keyword or phrase per line',
			displayOptions: { show: { keywordMode: ['replace'] } },
		},
		{
			displayName: 'How Keywords Match',
			name: 'matchMode',
			type: 'options',
			default: 'keep',
			options: [
				{ name: 'Keep Current', value: 'keep' },
				...matchModes.filter((m) => m.value !== 'all'),
			],
			displayOptions: { hide: { keywordMode: ['all'] } },
		},
	];
	if (comment)
		values.push(
			{
				displayName: 'Comments',
				name: 'watch',
				type: 'options',
				default: 'keep',
				options: [
					{ name: 'Keep Current', value: 'keep' },
					{ name: 'On Any Post or Reel', value: 'all' },
					{ name: 'On a Specific Post or Reel', value: 'one' },
				],
			},
			{
				displayName: 'Blotato Post ID',
				name: 'postId',
				type: 'string',
				default: '',
				description: 'Tracked Blotato ID from Published Post or Comment, on the same account',
				displayOptions: { show: { watch: ['one'] } },
			},
		);
	return step(
		comment ? 'commentTrigger' : 'messageTrigger',
		comment ? 'Comments' : 'Sends a DM',
		values,
	);
}
const updateFields: INodeProperties[] = [
	{
		displayName: 'State',
		name: 'dmStatus',
		type: 'options',
		default: 'keep',
		required: true,
		noDataExpression: true,
		displayOptions: { show: update },
		options: [
			{ name: 'Keep Current', value: 'keep' },
			{
				name: 'Publish',
				value: 'activate',
				description:
					'Publish or restore this automation. A new DM slot may incur an immediate charge.',
			},
			{
				name: 'Move to Draft',
				value: 'draft',
				description: 'Stop the automation. This does not lower the bill automatically.',
			},
		],
	},
	{
		displayName: 'Edits to a live automation take effect immediately.',
		name: 'liveEditNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { ...update, dmStatus: ['keep'] } },
	},
	{
		displayName:
			'Publishing can restore an archived automation. If another DM slot is needed, Blotato may charge you immediately.',
		name: 'activationNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { ...update, dmStatus: ['activate'] } },
	},
	{
		displayName: 'Update Fields',
		name: 'dmUpdates',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: update },
		options: [
			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				default: '',
				description: 'Up to 60 characters',
			},
			{ ...message, displayName: 'Message', name: 'dmMessage' },
			triggerUpdate(true),
			triggerUpdate(false),
			{ ...variantsField, displayName: 'Reply to the Comment', name: 'commentReply' },
			...optionFields.map((field) => ({
				...field,
				displayOptions: undefined,
				...(field.name === 'webhook' && {
					hint: 'Replacing the webhook removes any existing custom headers. Use a URL without secrets.',
				}),
			})),
			{
				displayName: 'Remove Fields',
				name: 'remove',
				type: 'multiOptions',
				default: [],
				description: 'Clear these settings. To remove every trigger, also select Move to Draft.',
				options: [
					{ name: 'Ask for a Follow', value: 'followGate' },
					{ name: 'Ask for an Email Address', value: 'emailGate' },
					{ name: 'Call a Webhook', value: 'webhook' },
					{ name: 'Comments', value: 'commentTrigger' },
					{ name: 'Link Buttons', value: 'buttons' },
					{ name: 'Reply to the Comment', value: 'commentReply' },
					{ name: 'Send a Follow-Up', value: 'followUp' },
					{ name: 'Send an Opening DM', value: 'openingDm' },
					{ name: 'Sends a DM', value: 'messageTrigger' },
				],
			},
		].sort((a, b) => a.displayName.localeCompare(b.displayName)) as INodeProperties[],
	},
];

const draftFields: INodeProperties[] = [
	{
		displayName: 'Creates a draft. No messages are sent. Publishing later may add a paid DM slot.',
		name: 'draftNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: create },
	},
	{
		displayName: 'Name',
		name: 'automationName',
		type: 'string',
		default: '',
		required: true,
		description: 'Up to 60 characters',
		displayOptions: { show: create },
	},
	{
		displayName: 'Platform',
		name: 'platform',
		type: 'options',
		default: 'instagram',
		required: true,
		options: [
			{ name: 'Facebook', value: 'facebook' },
			{ name: 'Instagram', value: 'instagram' },
		],
		displayOptions: { show: create },
	},
	{
		...accountField,
		typeOptions: { loadOptionsDependsOn: ['platform'] },
		displayOptions: { show: create },
	},
	{
		...facebookPageField,
		typeOptions: { loadOptionsDependsOn: ['accountId.value'] },
		displayOptions: { show: { ...create, platform: ['facebook'] } },
	},
	{
		displayName: 'When Someone',
		name: 'dmTrigger',
		type: 'options',
		default: 'comment',
		required: true,
		displayOptions: { show: create },
		options: [
			{ name: 'Both', value: 'both', description: 'Match a comment or a direct message' },
			{ name: 'Comments', value: 'comment', description: 'Top-level comments only' },
			{ name: 'Sends a DM', value: 'message', description: 'Incoming text messages only' },
			{ name: 'None', value: 'none', description: 'Add triggers later' },
		],
	},
	{
		displayName: 'Comments',
		name: 'dmWatch',
		type: 'options',
		default: 'one',
		required: true,
		displayOptions: { show: comments },
		options: [
			{ name: 'On Any Post or Reel', value: 'all' },
			{ name: 'On a Specific Post or Reel', value: 'one' },
		],
	},
	{
		...publishedPostField,
		name: 'dmPostId',
		displayName: 'Post or Reel',
		required: true,
		description:
			'Select a published post or enter its tracked Blotato post ID, such as postId from Comment → Get Many',
		typeOptions: { loadOptionsDependsOn: ['platform', 'accountId.value', 'facebookPageId.value'] },
		displayOptions: { show: { ...comments, dmWatch: ['one'] } },
	},
	...matchFields('comment'),
	...matchFields('message'),
	{
		...message,
		displayName: 'Message',
		name: 'dmMessage',
		required: true,
		displayOptions: { show: create },
	},
	{
		displayName: 'Reply to the Comment',
		name: 'publicReply',
		type: 'options',
		default: 'off',
		required: true,
		displayOptions: { show: comments },
		options: [
			{
				name: 'Blotato Defaults',
				value: 'default',
				description: 'Post one of Blotato’s replies after the first DM',
			},
			{ name: 'Custom', value: 'custom', description: 'Post one of your reply variants at random' },
			{ name: 'Off', value: 'off' },
		],
	},
	{
		...variantsField,
		required: true,
		displayOptions: { show: { ...comments, publicReply: ['custom'] } },
	},
	{
		displayName: 'Options',
		name: 'dmOptions',
		type: 'collection',
		default: {},
		placeholder: 'Add Option',
		displayOptions: { show: create },
		options: optionFields,
	},
];

const runStatuses = ['completed', 'expired', 'failed', 'running', 'superseded', 'waiting'];

export const dmAutomationProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['dmAutomation'] } },
		default: 'getAll',
		options: [
			{
				name: 'Create',
				value: 'create',
				action: 'Create a DM automation',
				description: 'Save an inactive draft. Publishing later may add a paid DM slot.',
			},
			{
				name: 'Delete',
				value: 'delete',
				action: 'Delete a DM automation',
				description:
					'Archive one DM automation only when explicitly requested. New runs stop. Queued messages can still send.',
			},
			{
				name: 'Get',
				value: 'get',
				action: 'Get a DM automation',
				description: 'Read one DM automation, including its triggers and messages',
			},
			{
				name: 'Get Analytics',
				value: 'getAnalytics',
				action: 'Get DM automation analytics',
				description: 'Get all-time run totals and the number of failures in the last 7 days',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many DM automations',
				description: 'List non-archived DM automations with run counts for the last 24 hours',
			},
			{
				name: 'List Logs',
				value: 'listLogs',
				action: 'List DM automation logs',
				description: 'Get the newest log entries for one automation or a specific run',
			},
			{
				name: 'List Runs',
				value: 'listRuns',
				action: 'List DM automation runs',
				description:
					'Get runs of one automation, optionally filtered by status and recent activity',
			},
			{
				name: 'Update',
				value: 'update',
				action: 'Update a DM automation',
				description:
					'Change selected fields or status. Live edits publish immediately and publishing may add a paid DM slot.',
			},
			{
				name: 'Update Trigger',
				value: 'setTriggerStatus',
				action: 'Update a DM automation trigger',
				description:
					'Enable or disable one comment or direct message trigger without changing the automation status',
			},
		],
	},
	...draftFields,
	{
		displayName: 'DM Automation',
		name: 'dmAutomationId',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		displayOptions: {
			show: {
				resource: ['dmAutomation'],
				operation: [
					'delete',
					'get',
					'getAnalytics',
					'listLogs',
					'listRuns',
					'setTriggerStatus',
					'update',
				],
			},
		},
		description:
			'Choose an automation or enter its Blotato ID. Use By ID for archived automations.',
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: 'Select a DM automation',
				typeOptions: { searchListMethod: 'getDmAutomations' },
			},
			{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. flow_abc123' },
		],
	},
	{
		displayName:
			'Blotato archives the automation and stops new runs. Queued messages can still send. Follow-ups still waiting on a timer are skipped. Keep the returned ID to restore with Update.',
		name: 'dmDeleteNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['dmAutomation'], operation: ['delete'] } },
	},
	...listControls(['dmAutomation'], ['getAll', 'listLogs', 'listRuns']),
	{
		displayName: 'Filters',
		name: 'dmLogFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['dmAutomation'], operation: ['listLogs'] } },
		options: [
			{
				displayName: 'Flow Run ID',
				name: 'flowRunId',
				type: 'string',
				default: '',
				placeholder: 'e.g. run_abc123',
				hint: 'Use the id from List Runs. Remove this filter to include logs from all runs.',
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'dmRunFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['dmAutomation'], operation: ['listRuns'] } },
		options: [
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				description:
					'Include runs with activity at or after this time, even if they started earlier',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'multiOptions',
				default: [],
				options: runStatuses.map((value) => ({
					name: value[0].toUpperCase() + value.slice(1),
					value,
				})),
				description: 'Include runs with any selected status. Leave empty for all statuses.',
			},
		],
	},
	...triggerStatusFields,
	...updateFields,
];

type Context = IExecuteFunctions | ILoadOptionsFunctions;

type HistoryQuery =
	| { id: string; child: 'runs'; filters: IDataObject }
	| { id: string; child: 'logs'; filters: { flowRunId?: string } };

async function read(
	ctx: Context,
	id?: string,
	qs?: IDataObject,
	child?: HistoryQuery['child'] | 'analytics',
) {
	const { server } = await ctx.getCredentials('blotatoApi');
	try {
		return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'GET',
			url:
				server +
				'/v2/dm-automations' +
				(id ? '/' + encodeURIComponent(id) : '') +
				(child ? '/' + child : ''),
			qs,
			arrayFormat: 'repeat',
			json: true,
		});
	} catch (error) {
		// Never forward raw responses containing automation settings to the workflow or agent.
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check that your Blotato account has permission to read DM automations.',
			404: id
				? 'DM automation not found. Check the ID and the selected Blotato credential.'
				: 'Check the selected Blotato credential and server.',
			429: 'Blotato rate limit reached. Wait before retrying or reduce the number of requests.',
		};
		throw new NodeOperationError(
			ctx.getNode(),
			hints[status] ?? 'Unable to read DM automations from Blotato. Try again later.',
		);
	}
}

function automation(
	row: IDataObject,
	expectedId?: string,
	invalidResponse = 'Blotato did not return the requested DM automation.',
): IDataObject {
	if (
		typeof row?.id !== 'string' ||
		!row.id ||
		(expectedId && row.id !== expectedId) ||
		typeof row.name !== 'string' ||
		typeof row.isActive !== 'boolean' ||
		(row.platform !== 'instagram' && row.platform !== 'facebook') ||
		!Array.isArray(row.triggers)
	)
		throw new Error(invalidResponse);

	// Webhook URLs and custom headers can carry credentials. Only expose the method.
	const { webhook, ...flow } = row;
	const method = (webhook as IDataObject | undefined)?.method;
	if (typeof method === 'string' && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method))
		flow.webhook = { method };
	return flow;
}

async function deleteAutomation(ctx: IExecuteFunctions, id: string): Promise<IDataObject> {
	const { server } = await ctx.getCredentials('blotatoApi');
	const unconfirmed = 'Deletion is unconfirmed. Check the automation in Blotato before retrying.';
	let result;
	try {
		result = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'DELETE',
			url: server + '/v2/dm-automations/' + encodeURIComponent(id),
			json: true,
		});
	} catch (error) {
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check your permission to delete DM automations.',
			404: 'DM automation not found. Check the ID and the selected Blotato credential.',
			429: 'Blotato rate limit reached. Wait before retrying.',
		};
		throw new NodeOperationError(ctx.getNode(), hints[status] ?? unconfirmed);
	}
	if (result?.flow?.isActive !== false) throw new Error(unconfirmed);
	return automation(result.flow, id, unconfirmed);
}

function runFilters(ctx: IExecuteFunctions, index: number): IDataObject {
	const { status, since } = ctx.getNodeParameter('dmRunFilters', index, {}) as IDataObject;
	const qs: IDataObject = {};
	if (status !== undefined) {
		if (!Array.isArray(status) || status.some((value) => !runStatuses.includes(value)))
			throw new Error('Choose valid DM automation run statuses.');
		if (status.length) qs.status = status;
	}
	if (since !== undefined && since !== '') {
		const time = Date.parse(String(since));
		if (!Number.isFinite(time)) throw new Error('Choose a valid date and time for Since.');
		qs.since = new Date(time).toISOString();
	}
	return qs;
}

function automationRun(row: IDataObject): IDataObject {
	const { id, contactId, platform, status, createdAt, updatedAt, error } = row ?? {};
	if (
		![id, contactId, createdAt, updatedAt].every(
			(value) => typeof value === 'string' && value.length,
		) ||
		(platform !== 'instagram' && platform !== 'facebook') ||
		typeof status !== 'string' ||
		!runStatuses.includes(status) ||
		(error != null && typeof (error as IDataObject).message !== 'string')
	)
		throw new Error('Blotato returned an invalid DM automation run.');
	// A failed run is an ordinary result, including its recovery instructions.
	return { id, contactId, platform, status, createdAt, updatedAt, ...(error != null && { error }) };
}

function automationAnalytics(row: IDataObject): IDataObject {
	const { triggered, completed, failed, issues } = row ?? {};
	if (
		![triggered, completed, failed, issues].every(
			(count) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0,
		)
	)
		throw new Error('Blotato returned invalid DM automation analytics.');
	return { triggered, completed, failed, issues };
}

function logFilters(ctx: IExecuteFunctions, index: number): { flowRunId?: string } {
	const filters = ctx.getNodeParameter('dmLogFilters', index, {}) as IDataObject;
	if (!filters || typeof filters !== 'object' || Array.isArray(filters))
		throw new Error(
			'Use Filters to specify a Flow Run ID or remove the filter to include all runs.',
		);
	if (!('flowRunId' in filters)) return {};
	const { flowRunId } = filters;
	if (typeof flowRunId !== 'string' || !flowRunId.trim())
		throw new Error('Enter a Flow Run ID from List Runs or remove the filter to include all runs.');
	return { flowRunId: flowRunId.trim() };
}

function automationLog(row: IDataObject, expectedRunId?: string): IDataObject {
	const { id, flowRunId, nodeId, level, message, context, createdAt } = row ?? {};
	if (
		![id, flowRunId, createdAt].every((value) => typeof value === 'string' && value.trim()) ||
		(nodeId !== null && typeof nodeId !== 'string') ||
		(level !== 'info' && level !== 'warning' && level !== 'error') ||
		typeof message !== 'string' ||
		!context ||
		typeof context !== 'object' ||
		Array.isArray(context)
	)
		throw new Error('Blotato returned an invalid DM automation log entry.');
	if (expectedRunId !== undefined && flowRunId !== expectedRunId)
		throw new Error('Blotato returned logs for a different run. Check the Flow Run ID.');
	return { id, flowRunId, nodeId, level, message, context, createdAt };
}

async function page(ctx: Context, limit: number, cursor?: string, history?: HistoryQuery) {
	const qs = { ...history?.filters, limit, ...(cursor && { cursor }) };
	const result = await read(ctx, history?.id, qs, history?.child);
	if (!Array.isArray(result?.items) || (result.cursor != null && typeof result.cursor !== 'string'))
		throw new NodeOperationError(ctx.getNode(), 'Blotato returned an invalid DM automation list.');
	const items: IDataObject[] = result.items.map((row: IDataObject) => {
		if (history?.child === 'logs') return automationLog(row, history.filters.flowRunId);
		if (history?.child === 'runs') return automationRun(row);
		return automation(row);
	});
	return { items, cursor: result.cursor as string | undefined };
}

export async function getDmAutomations(
	this: ILoadOptionsFunctions,
	_filter?: string,
	cursor?: string,
): Promise<INodeListSearchResult> {
	const result = await page(this, 50, cursor);
	return {
		results: result.items.map(({ id, name, platform }) => ({
			name: [name, platform === 'instagram' ? 'Instagram' : 'Facebook', id].join(' · '),
			value: String(id),
		})),
		paginationToken: result.cursor,
	};
}

async function listItems(ctx: IExecuteFunctions, index: number, history?: HistoryQuery) {
	const all = ctx.getNodeParameter('returnAll', index, false);
	const limit = all ? Infinity : Number(ctx.getNodeParameter('limit', index, 50));
	if (!all && (!Number.isSafeInteger(limit) || limit < 1))
		throw new Error('Enter a positive whole number for Limit.');

	const results: IDataObject[] = [];
	const seen = new Set<string>();
	let cursor: string | undefined;
	do {
		const next = await page(ctx, Math.min(250, limit - results.length), cursor, history);
		results.push(...next.items.slice(0, limit - results.length));
		cursor = next.cursor;
		if (!cursor || results.length >= limit) break;
		if (seen.has(cursor))
			throw new Error('Blotato returned a repeated DM automation cursor. Try a smaller limit.');
		seen.add(cursor);
	} while (cursor);
	return results;
}

export async function executeDmAutomation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	try {
		if (operation === 'create') return [automation(await createDraft(this, index))];
		if (
			[
				'delete',
				'get',
				'getAnalytics',
				'listLogs',
				'listRuns',
				'update',
				'setTriggerStatus',
			].includes(operation)
		) {
			const id = locatorId(this.getNodeParameter('dmAutomationId', index, ''));
			if (!id || id === '.' || id === '..')
				throw new Error('Choose a DM automation or enter its Blotato ID.');
			if (operation === 'delete') return [await deleteAutomation(this, id)];
			if (operation === 'getAnalytics')
				return [automationAnalytics((await read(this, id, undefined, 'analytics'))?.analytics)];
			if (operation === 'listLogs')
				return await listItems(this, index, {
					id,
					child: 'logs',
					filters: logFilters(this, index),
				});
			if (operation === 'listRuns')
				return await listItems(this, index, {
					id,
					child: 'runs',
					filters: runFilters(this, index),
				});
			const load = async () => automation((await read(this, id))?.flow, id);
			if (operation === 'setTriggerStatus') return [await setTriggerStatus(this, index, load)];
			if (operation === 'update')
				return [automation(await updateAutomation(this, index, id, load), id)];
			return [await load()];
		}
		if (operation !== 'getAll') throw new Error('Choose a valid DM automation operation.');
		return await listItems(this, index);
	} catch (error) {
		if (this.continueOnFail()) return [{ error: error.message }];
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
