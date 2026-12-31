import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

const buyCredits = { resource: ['billing'], operation: ['buyCredits'] };

export const creditProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['billing'] } },
		default: 'getCreditBalance',
		options: [
			{
				name: 'Buy Credits',
				value: 'buyCredits',
				action: 'Buy credits',
				description:
					'Create a Stripe checkout link. Only the account owner can complete payment in the browser.',
			},
			{
				name: 'Get Credit Balance',
				value: 'getCreditBalance',
				action: 'Get credit balance',
				description:
					'Get the remaining credits, account email, purchase limits and current pricing',
			},
		],
	},
	{
		displayName:
			'Check the account email and price with Get Credit Balance first. Credits cannot be transferred. This step creates a link. The owner pays only at checkout.',
		name: 'creditNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: buyCredits },
	},
	{
		displayName: 'Quantity',
		name: 'quantity',
		type: 'number',
		default: 1000,
		required: true,
		typeOptions: { minValue: 1000, maxValue: 10000 },
		displayOptions: { show: buyCredits },
		description: 'Number of credits to buy, from 1,000 to 10,000',
	},
	{
		displayName: 'Options',
		name: 'creditOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: buyCredits },
		options: [{ displayName: 'Referral Code', name: 'referral', type: 'string', default: '' }],
	},
];

function checkoutBody(ctx: IExecuteFunctions, index: number): IDataObject {
	const quantity = ctx.getNodeParameter('quantity', index);
	if (
		typeof quantity !== 'number' ||
		!Number.isInteger(quantity) ||
		quantity < 1000 ||
		quantity > 10000
	)
		throw new Error('Enter a whole number from 1,000 to 10,000 for Quantity.');
	const options = ctx.getNodeParameter('creditOptions', index, {}) as IDataObject;
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('Use Options to enter a referral code.');
	const { referral } = options;
	if (referral != null && typeof referral !== 'string')
		throw new Error('Enter a text referral code or remove the option.');
	const code = referral?.trim();
	return { quantity, ...(code && { referral: code }) };
}

function creditBalance(row: IDataObject): IDataObject {
	const { creditsRemaining, accountEmail, purchaseQuantityRange, pricePer1000CreditsUsd } =
		row ?? {};
	const { min, max } = (purchaseQuantityRange as IDataObject) ?? {};
	if (
		!Number.isSafeInteger(creditsRemaining) ||
		typeof accountEmail !== 'string' ||
		!accountEmail.trim() ||
		typeof min !== 'number' ||
		!Number.isSafeInteger(min) ||
		min <= 0 ||
		typeof max !== 'number' ||
		!Number.isSafeInteger(max) ||
		max < min ||
		typeof pricePer1000CreditsUsd !== 'number' ||
		!Number.isFinite(pricePer1000CreditsUsd) ||
		pricePer1000CreditsUsd < 0
	)
		throw new Error('Blotato returned an invalid credit balance or pricing.');
	return {
		creditsRemaining,
		accountEmail,
		purchaseQuantityRange: { min, max },
		pricePer1000CreditsUsd,
	};
}

function checkoutLink(row: IDataObject): IDataObject {
	const checkoutUrl = row?.checkoutUrl;
	const url =
		typeof checkoutUrl === 'string' && URL.canParse(checkoutUrl) ? new URL(checkoutUrl) : null;
	if (
		!url ||
		url.protocol !== 'https:' ||
		url.origin !== 'https://checkout.stripe.com' ||
		url.username ||
		url.password ||
		url.pathname === '/'
	)
		throw new Error('Blotato did not return a valid Stripe checkout link.');
	return { checkoutUrl };
}

export async function executeCredit(
	this: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject> {
	try {
		if (operation !== 'getCreditBalance' && operation !== 'buyCredits')
			throw new Error('Choose a valid credits operation.');
		const purchase = operation === 'buyCredits';
		const body = purchase ? checkoutBody(this, index) : undefined;
		const { server } = await this.getCredentials('blotatoApi');
		let result;
		try {
			result = await this.helpers.httpRequestWithAuthentication.call(this, 'blotatoApi', {
				method: purchase ? 'POST' : 'GET',
				url: server + '/v2/credits',
				json: true,
				...(body && { body }),
			});
		} catch (error) {
			const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
			const hints: Record<number, string> = {
				400: 'Check Quantity and the optional referral code.',
				401: 'Check your Blotato API key.',
				403: 'Check that your Blotato account has permission to access credits.',
				429: purchase
					? 'Blotato limits checkout links to 10 requests per hour. Wait before retrying.'
					: 'Blotato rate limit reached. Wait before retrying.',
			};
			throw new NodeOperationError(
				this.getNode(),
				hints[status] ??
					(purchase
						? 'Unable to create a credit checkout link.'
						: 'Unable to read the credit balance.'),
			);
		}
		return purchase ? checkoutLink(result) : creditBalance(result);
	} catch (error) {
		if (this.continueOnFail()) return { error: error.message };
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
