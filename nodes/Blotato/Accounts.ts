import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

export const accountField: INodeProperties = {
	displayName: 'Account',
	name: 'accountId',
	type: 'resourceLocator',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select an account for the chosen platform',
			typeOptions: {
				searchListMethod: 'getAccounts',
				searchable: false,
			},
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 1234',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '^[1-9]+[0-9]*$',
						errorMessage: 'Not a valid account ID',
					},
				},
			],
		},
	],
	default: { mode: 'list', value: '' },
	required: true,
	description: 'Your Blotato social media account ID',
};

export const facebookPageField: INodeProperties = {
	displayName: 'Facebook Page',
	name: 'facebookPageId',
	type: 'resourceLocator',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a Facebook Page for this account',
			typeOptions: {
				searchListMethod: 'getSubaccounts',
			},
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 123456789012345',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '^[0-9]+$',
						errorMessage: 'Not a valid Facebook Page ID (only numbers)',
					},
				},
			],
		},
	],
	default: { mode: 'list', value: '' },
	required: true,
	description: 'The Facebook Page for the selected account',
};

export const accountProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['pinterestBoard'] } },
		default: 'getAll',
		options: [
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many boards',
				description: 'List up to 250 boards owned by a connected Pinterest account',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['user'] } },
		default: 'getUsage',
		options: [
			{
				name: 'Get Usage',
				value: 'getUsage',
				action: 'Get account usage',
				description:
					'Get connected channel, monthly contact and DM account usage for the current user',
			},
		],
	},
];

type Board = { id: string; name: string };
type Context = IExecuteFunctions | ILoadOptionsFunctions;

export function locatorId(input: unknown): string {
	const value = typeof input === 'object' && input && 'value' in input ? input.value : input;
	if (typeof value === 'string') return value.trim();
	return Number.isSafeInteger(value) ? String(value) : '';
}

async function read(ctx: Context, path: string, qs?: IDataObject) {
	const { server } = await ctx.getCredentials('blotatoApi');
	try {
		return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'GET',
			url: server + path,
			json: true,
			qs,
		});
	} catch (error) {
		const data = error.response?.data ?? error.cause?.response?.data ?? error;
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check the Blotato account and plan permissions.',
			429: 'Wait before retrying or reduce the number of requests.',
		};
		const hint =
			qs && [403, 404, 422].includes(status)
				? 'Choose a connected Pinterest account or reconnect it in Blotato.'
				: hints[status];
		throw new NodeOperationError(
			ctx.getNode(),
			[data.message || error.message, data.action || hint].filter(Boolean).join(' ') ||
				'Blotato request failed.',
		);
	}
}

async function boards(ctx: Context, accountId: string): Promise<Board[]> {
	if (!/^[1-9]\d*$/.test(accountId))
		throw new Error('Choose a connected Pinterest account or enter its Blotato account ID.');
	const result = await read(ctx, '/v2/social/pinterest/boards', { accountId });
	if (
		!Array.isArray(result?.items) ||
		!result.items.every(
			(board: Board) => typeof board?.id === 'string' && board.id && typeof board.name === 'string',
		)
	)
		throw new Error('Blotato returned an invalid Pinterest board list.');
	return result.items;
}

export async function getPinterestBoards(
	this: ILoadOptionsFunctions,
	filter = '',
): Promise<INodeListSearchResult> {
	const accountId = locatorId(this.getNodeParameter('accountId', ''));
	if (!accountId) return { results: [] };
	const items = await boards(this, accountId);
	const query = filter.trim().toLowerCase();
	return {
		results: items
			.filter(({ name, id }) => name.toLowerCase().includes(query) || id.includes(query))
			.map(({ id, name }) => ({ name, value: id })),
	};
}

export async function executeAccountRead(
	this: IExecuteFunctions,
	resource: 'pinterestBoard' | 'user',
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	try {
		if (resource === 'pinterestBoard' && operation === 'getAll') {
			return await boards(this, locatorId(this.getNodeParameter('accountId', index)));
		}
		if (resource === 'user' && operation === 'getUsage') {
			const usage = await read(this, '/v2/users/me/usage');
			if (
				![usage?.accounts, usage?.contacts, usage?.dmAccounts].every(Number.isInteger) ||
				!(usage.contactsLimit === 'unlimited' || Number.isInteger(usage.contactsLimit))
			) {
				throw new Error('Blotato returned invalid usage data.');
			}
			return [usage];
		}
		throw new Error('Choose a valid account or user operation.');
	} catch (error) {
		if (this.continueOnFail()) return [{ error: error.message }];
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
