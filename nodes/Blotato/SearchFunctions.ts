import type {
	ILoadOptionsFunctions,
	INodeListSearchItems,
	INodeListSearchResult,
	INodePropertyOptions,
	IHttpRequestOptions,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { locatorId } from './Accounts';
import { inboxPlatform } from './InboxRead';

type AccountSearchItem = {
	id: string;
	platform: string;
	fullname: string;
	username: string;
};

type TemplateSearchItem = {
	id: string;
	name: string;
	description: string;
	type: string;
	inputs?: Record<string, any>;
};

// Keep service responses and credential details out of editor errors.
export function lookupError(ctx: ILoadOptionsFunctions, error: unknown, subject: string) {
	const e = error as {
		statusCode?: number | string;
		status?: number;
		httpCode?: number | string;
		response?: { status?: number };
		cause?: { response?: { status?: number } };
	};
	const status = Number(
		e?.statusCode ?? e?.response?.status ?? e?.httpCode ?? e?.status ?? e?.cause?.response?.status,
	);
	const hints: Record<number, string> = {
		401: 'Check the API key in your Blotato API credential.',
		402: 'Check your plan and billing in Blotato.',
		403: 'Check your Blotato account permissions and plan access.',
		429: 'Blotato’s rate limit was reached. Wait before trying again.',
	};
	const retry =
		subject === 'YouTube playlists'
			? 'Reconnect the channel in Blotato if the problem persists.'
			: 'Check the connection to Blotato and try again.';
	return new NodeApiError(
		ctx.getNode(),
		{},
		{
			message: `Could not load ${subject}. ${hints[status] ?? retry}`,
			httpCode: status ? String(status) : undefined,
		},
	);
}

export async function getAccounts(this: ILoadOptionsFunctions): Promise<INodeListSearchResult> {
	const resource = this.getNodeParameter('resource', '');
	const inbox =
		resource === 'comment' ||
		resource === 'conversation' ||
		resource === 'dmAutomation' ||
		resource === 'message' ||
		['newMessage', 'newComment'].includes(String(this.getNodeParameter('event', '')));
	let platform;
	if (resource === 'comment') {
		platform = inboxPlatform(this, 'comment');
	} else if (resource === 'message') {
		platform =
			this.getNodeParameter('operation', '') === 'send'
				? this.getNodeParameter('platform', '')
				: inboxPlatform(this, 'message');
	} else if (resource === 'conversation') {
		platform = this.getNodeParameter('conversationFilters.platform', '');
	} else {
		platform = resource === 'pinterestBoard' ? 'pinterest' : this.getNodeParameter('platform', 0);
	}
	const credentials = await this.getCredentials('blotatoApi');

	const options: IHttpRequestOptions = {
		method: 'GET',
		url: `${credentials.server}/v2/users/me/accounts`,
		qs: platform && platform !== 'all' ? { platform } : {},
	};

	let responseData;
	try {
		responseData = await this.helpers.httpRequestWithAuthentication.call(
			this,
			'blotatoApi',
			options,
		);
	} catch (error) {
		throw lookupError(this, error, 'accounts');
	}

	const accounts: AccountSearchItem[] = responseData.items;
	if (inbox) {
		return {
			results: accounts
				.filter((item) => ['instagram', 'facebook'].includes(item.platform))
				.map((item) => ({
					name: [
						item.platform === 'instagram' ? 'Instagram' : 'Facebook',
						item.fullname || item.username,
						item.id,
					]
						.filter(Boolean)
						.join(' · '),
					value: item.id,
				})),
		};
	}

	const results: INodeListSearchItems[] = accounts.map((item: AccountSearchItem) => ({
		name: item.fullname || item.username,
		value: item.id,
		url: `${credentials.server}/v2/accounts/${item.id}`,
	}));

	return { results };
}

type SubaccountSearchItem = {
	id: string;
	accountId: string;
	name: string;
};

async function fetchSubaccounts(
	this: ILoadOptionsFunctions,
	accountId: string,
	platform: string,
	server: string,
): Promise<SubaccountSearchItem[]> {
	try {
		const response = await this.helpers.httpRequestWithAuthentication.call(this, 'blotatoApi', {
			method: 'GET',
			url: `${server}/v2/users/me/accounts/${encodeURIComponent(accountId)}/subaccounts`,
			qs: { platform },
		});
		return response.items;
	} catch (error) {
		throw lookupError(this, error, platform === 'youtube' ? 'YouTube playlists' : 'destinations');
	}
}

async function connectedOptions(
	this: ILoadOptionsFunctions,
	platform: string,
): Promise<INodePropertyOptions[]> {
	const accountId = locatorId(this.getNodeParameter('accountId', ''));
	if (!accountId) return [];

	const credentials = await this.getCredentials('blotatoApi');
	const items = await fetchSubaccounts.call(
		this,
		accountId,
		platform,
		credentials.server as string,
	);
	return items.map(({ name, id }) => ({ name, value: id }));
}

export async function getYoutubePlaylists(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	return connectedOptions.call(this, 'youtube');
}

async function connectedList(
	this: ILoadOptionsFunctions,
	platform: string,
): Promise<INodeListSearchResult> {
	return { results: await connectedOptions.call(this, platform) };
}

export function getSlackChannels(this: ILoadOptionsFunctions) {
	return connectedList.call(this, 'slack');
}

export function getDiscordChannels(this: ILoadOptionsFunctions) {
	return connectedList.call(this, 'discord');
}

export function getGoogleLocations(this: ILoadOptionsFunctions) {
	return connectedList.call(this, 'googlebusiness');
}

export async function getSubaccounts(this: ILoadOptionsFunctions): Promise<INodeListSearchResult> {
	if (
		this.getNodeParameter('resource', '') === 'message' ||
		this.getNodeParameter('resource', '') === 'dmAutomation' ||
		this.getNodeParameter('event', '') === 'newMessage'
	) {
		return connectedList.call(this, 'facebook');
	}
	const platform = this.getNodeParameter('platform', '') as string;
	const accountId = locatorId(this.getNodeParameter('accountId', ''));
	if (!accountId) {
		return { results: [{ name: 'Please Select an Account Above First', value: '' }] };
	}

	const credentials = await this.getCredentials('blotatoApi');
	const items = await fetchSubaccounts.call(
		this,
		accountId,
		platform,
		credentials.server as string,
	);
	return {
		results: items.map((item) => ({
			name: item.name,
			value: item.id,
			url: `${credentials.server}/v2/accounts/${item.accountId}/subaccounts/${item.id}`,
		})),
	};
}

export async function getTemplates(this: ILoadOptionsFunctions): Promise<INodeListSearchResult> {
	const credentials = await this.getCredentials('blotatoApi');

	const options: IHttpRequestOptions = {
		method: 'GET',
		url: `${credentials.server}/v2/videos/templates`,
	};

	let responseData;
	try {
		responseData = await this.helpers.httpRequestWithAuthentication.call(
			this,
			'blotatoApi',
			options,
		);
	} catch (error) {
		throw lookupError(this, error, 'templates');
	}

	const templates = responseData.items || responseData;

	const results: INodeListSearchItems[] = templates.map((item: TemplateSearchItem) => ({
		name: `${item.description}`,
		value: item.id,
		description: item.type ? `Type: ${item.type}` : undefined,
	}));

	return { results };
}
