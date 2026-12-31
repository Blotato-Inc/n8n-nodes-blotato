import type { IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

const locationPath = /^accounts\/\d+\/locations\/\d+$/;
const show = { resource: ['post'], operation: ['create'], platform: ['googlebusiness'] };
const buttonLinks = ['BOOK', 'SHOP', 'LEARN_MORE', 'ORDER', 'SIGN_UP'];

export const googleBusinessFields: INodeProperties[] = [
	{
		displayName: 'Location',
		name: 'googleLocationId',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		displayOptions: { show },
		typeOptions: { loadOptionsDependsOn: ['accountId.value'] },
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: 'Select a connected location',
				typeOptions: { searchListMethod: 'getGoogleLocations' },
			},
			{
				displayName: 'By ID',
				name: 'id',
				type: 'string',
				placeholder: 'accounts/123/locations/456',
				validation: [
					{
						type: 'regex',
						properties: {
							regex: locationPath.source,
							errorMessage: 'Enter the full location ID, such as accounts/123/locations/456',
						},
					},
				],
			},
		],
		description: 'Choose a location connected to this account in Blotato',
	},
	{
		displayName: 'Post Type',
		name: 'googleTopicType',
		type: 'options',
		options: [
			{ name: 'Update', value: 'STANDARD' },
			{ name: 'Event', value: 'EVENT' },
			{ name: 'Offer', value: 'OFFER' },
		],
		default: 'STANDARD',
		required: true,
		displayOptions: { show },
	},
];

export const googleBusinessDetails: INodeProperties[] = [
	{
		displayName: 'Image URL',
		name: 'postContentMediaUrls',
		type: 'string',
		default: '',
		placeholder: 'https://example.com/image.jpg',
		displayOptions: { show },
		description: 'One public JPEG or PNG, 10 KB to 5 MB, at least 250 × 250 pixels',
	},
	...[
		['Title', 'googleTitle', 'Event or offer title'],
		['Start Date', 'googleStartDate', 'YYYY-MM-DD'],
		['Start Time', 'googleStartTime', 'HH:mm'],
		['End Date', 'googleEndDate', 'YYYY-MM-DD'],
		['End Time', 'googleEndTime', 'HH:mm'],
	].map(
		([displayName, name, placeholder]): INodeProperties => ({
			displayName,
			name,
			type: 'string',
			default: '',
			placeholder,
			required: true,
			displayOptions: { show: { ...show, googleTopicType: ['EVENT', 'OFFER'] } },
			description:
				name === 'googleTitle'
					? placeholder
					: 'Use the local date and 24-hour time at the business location',
		}),
	),
];

export const googleBusinessOptions: INodeProperties[] = [
	{
		displayName: 'Button',
		name: 'googleButton',
		type: 'fixedCollection',
		default: { action: { actionType: 'LEARN_MORE', url: '' } },
		placeholder: 'Add Button',
		options: [
			{
				name: 'action',
				displayName: 'Action',
				values: [
					{
						displayName: 'Action',
						name: 'actionType',
						required: true,
						type: 'options',
						default: 'LEARN_MORE',
						options: [
							{ name: 'Book', value: 'BOOK' },
							{ name: 'Buy', value: 'SHOP' },
							{
								name: 'Call Now',
								value: 'CALL',
								description: 'Use the phone number on the Business Profile',
							},
							{ name: 'Learn More', value: 'LEARN_MORE' },
							{ name: 'Order Online', value: 'ORDER' },
							{ name: 'Sign Up', value: 'SIGN_UP' },
						],
					},
					{
						displayName: 'Button URL',
						name: 'url',
						type: 'string',
						default: '',
						required: true,
						placeholder: 'https://example.com/book',
						displayOptions: { show: { actionType: buttonLinks } },
					},
				],
			},
		],
		displayOptions: {
			show: { '/platform': show.platform, '/googleTopicType': ['STANDARD', 'EVENT'] },
		},
	},
	...[
		['Coupon Code', 'googleCouponCode'],
		['Redemption URL', 'googleRedeemOnlineUrl'],
		['Terms and Conditions', 'googleTermsConditions'],
	].map(
		([displayName, name]): INodeProperties => ({
			displayName,
			name,
			type: 'string',
			default: '',
			displayOptions: { show: { '/platform': show.platform, '/googleTopicType': ['OFFER'] } },
		}),
	),
];

export type GoogleBusinessOptions = {
	googleButton?: { action?: { actionType: string; url?: string } };
	googleCouponCode?: string;
	googleRedeemOnlineUrl?: string;
	googleTermsConditions?: string;
};

function validDate(date: string) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
	const parsed = new Date(date);
	return !isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function googleBusinessTarget(
	this: IExecuteFunctions,
	itemIndex: number,
	{ text, mediaUrls }: { text: string; mediaUrls: string[] },
	options: GoogleBusinessOptions,
) {
	const invalid = (message: string) =>
		new NodeOperationError(this.getNode(), message, { itemIndex });
	const field = (name: string, fallback = '') => {
		const value = this.getNodeParameter(name, itemIndex, fallback);
		return typeof value === 'string' ? value.trim() : '';
	};
	const url = (value: string, label: string) => {
		if (!/^https?:\/\/\S+$/.test(value) || !URL.canParse(value)) {
			throw invalid(`Enter an HTTP or HTTPS URL for ${label}.`);
		}
		return value;
	};

	const location = this.getNodeParameter('googleLocationId', itemIndex, '') as
		| string
		| { value: string };
	const id = typeof location === 'string' ? location : location?.value;
	const locationId = typeof id === 'string' ? id.trim() : '';
	if (!locationPath.test(locationId)) {
		throw invalid(
			'Choose a connected location or enter its full ID, such as accounts/123/locations/456.',
		);
	}
	if (typeof text !== 'string' || !text.trim() || text.length > 1500) {
		throw invalid('Enter Google Business Profile post text of up to 1,500 characters.');
	}
	if (mediaUrls.length > 1) throw invalid('Google Business Profile supports at most one image.');
	if (mediaUrls.length) {
		const image = url(mediaUrls[0].trim(), 'Image URL');
		if (
			/\.(?:mp4|mov|webm|avi|m4v|mkv|gif|webp|svg|avif|heic|bmp|tiff?)$/i.test(
				new URL(image).pathname,
			)
		) {
			throw invalid('Google Business Profile accepts only JPEG or PNG images.');
		}
		mediaUrls[0] = image;
	}

	const topicType = field('googleTopicType', 'STANDARD');
	if (!['STANDARD', 'EVENT', 'OFFER'].includes(topicType)) {
		throw invalid('Choose Update, Event or Offer for the Google Business Profile post.');
	}
	const target = { targetType: 'googlebusiness', locationId, topicType };
	let event;
	if (topicType !== 'STANDARD') {
		const title = field('googleTitle');
		const startDate = field('googleStartDate');
		const startTime = field('googleStartTime');
		const endDate = field('googleEndDate');
		const endTime = field('googleEndTime');
		if (!title) throw invalid('Enter a title for the event or offer.');
		if (!validDate(startDate) || !validDate(endDate)) {
			throw invalid('Enter valid start and end dates in YYYY-MM-DD format.');
		}
		const time = /^([01]\d|2[0-3]):[0-5]\d$/;
		if (!time.test(startTime) || !time.test(endTime)) {
			throw invalid('Enter local start and end times in 24-hour HH:mm format.');
		}
		// Compare fixed-width local values without applying the workflow time zone.
		if (endDate + endTime <= startDate + startTime) {
			throw invalid('The event or offer must end after it starts.');
		}
		event = { title, startDate, startTime, endDate, endTime };
	}

	if (topicType === 'OFFER') {
		const couponCode = options.googleCouponCode?.trim();
		const redeemOnlineUrl = options.googleRedeemOnlineUrl?.trim();
		const termsConditions = options.googleTermsConditions?.trim();
		const offer = {
			...(couponCode && { couponCode }),
			...(redeemOnlineUrl && { redeemOnlineUrl: url(redeemOnlineUrl, 'Redemption URL') }),
			...(termsConditions && { termsConditions }),
		};
		return { ...target, event, ...(Object.keys(offer).length && { offer }) };
	}

	const button = options.googleButton?.action;
	const actionType = button?.actionType;
	if (actionType && actionType !== 'CALL' && !buttonLinks.includes(actionType)) {
		throw invalid('Choose a valid Google Business Profile button.');
	}
	const callToAction = actionType && {
		actionType,
		...(actionType !== 'CALL' && { url: url(button.url?.trim() ?? '', 'Button URL') }),
	};
	return { ...target, ...(event && { event }), ...(callToAction && { callToAction }) };
}
