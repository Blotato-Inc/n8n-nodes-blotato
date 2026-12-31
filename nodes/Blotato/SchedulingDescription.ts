import type { INodeProperties } from 'n8n-workflow';
import { listControls, postPlatforms } from './PostDescription';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
	(name) => ({ name, value: name.toLowerCase() }),
);
const scheduled = { resource: ['scheduledPost'] };
const slots = { resource: ['postingSlot'] };
const update = { ...scheduled, operation: ['update'] };
const create = { ...slots, operation: ['create'] };
const next = { ...slots, operation: ['nextAvailable'] };

function locator(
	displayName: string,
	name: string,
	searchListMethod: string,
	show: Record<string, string[]>,
): INodeProperties {
	return {
		displayName,
		name,
		type: 'resourceLocator',
		required: true,
		default: { mode: 'list', value: '' },
		displayOptions: { show },
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: { searchListMethod, searchable: false },
			},
			{ displayName: 'By ID', name: 'id', type: 'string' },
		],
	};
}

const platform: INodeProperties = {
	displayName: 'Platform',
	name: 'platform',
	type: 'options',
	required: true,
	default: 'instagram',
	options: postPlatforms,
};

const account: INodeProperties = {
	displayName: 'Account ID',
	name: 'accountId',
	type: 'string',
	default: '',
	description: 'Blotato account ID. Leave blank to include every account on this platform.',
};
const subaccount: INodeProperties = {
	displayName: 'Subaccount ID',
	name: 'subaccountId',
	type: 'string',
	default: '',
	description:
		'Platform ID of a page, channel or location. Leave blank to include every subaccount.',
};

export const schedulingProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: scheduled },
		default: 'getAll',
		options: [
			{
				name: 'Delete',
				value: 'cancel',
				action: 'Delete a scheduled post',
				description: 'Delete a scheduled post and cancel its publishing job',
			},
			{
				name: 'Get',
				value: 'get',
				action: 'Get a scheduled post',
				description: 'Get a future post by schedule ID',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many scheduled posts',
				description: 'List future posts in chronological order',
			},
			{
				name: 'Update',
				value: 'update',
				action: 'Update a scheduled post',
				description: 'Change the time, content or both for a future post',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: slots },
		default: 'getAll',
		options: [
			{
				name: 'Create',
				value: 'create',
				action: 'Create a schedule slot',
				description: 'Create a recurring weekly time in UTC',
			},
			{
				name: 'Delete',
				value: 'delete',
				action: 'Delete a schedule slot',
				description: 'Remove an unused time from the weekly schedule',
			},
			{
				name: 'Find Next Available',
				value: 'nextAvailable',
				action: 'Find the next available schedule slot',
				description: 'Find the next free time without scheduling a post',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many schedule slots',
				description: 'List recurring weekly times and destinations',
			},
			{
				name: 'Update Targets',
				value: 'replaceTargets',
				action: 'Update schedule slot targets',
				description: 'Replace all destinations for an existing time',
			},
		],
	},
	...listControls(['scheduledPost', 'postingSlot']),
	locator('Scheduled Post', 'scheduleId', 'getScheduledPosts', {
		...scheduled,
		operation: ['get', 'update', 'cancel'],
	}),
	{
		displayName: 'Change',
		name: 'change',
		type: 'options',
		required: true,
		default: 'time',
		displayOptions: { show: update },
		options: [
			{ name: 'Time Only', value: 'time' },
			{ name: 'Content Only', value: 'content' },
			{ name: 'Time and Content', value: 'both' },
		],
	},
	{
		displayName: 'Scheduled Time',
		name: 'scheduledTime',
		type: 'dateTime',
		required: true,
		default: '',
		displayOptions: { show: { ...update, change: ['time', 'both'] } },
		description:
			'Future time within your plan’s scheduling window. Changing the time clears the previous slot assignment.',
	},
	{
		displayName: 'Content Changes',
		name: 'contentChanges',
		type: 'collection',
		default: {},
		required: true,
		placeholder: 'Add Field',
		displayOptions: { show: { ...update, change: ['content', 'both'] } },
		description:
			'Only selected fields are replaced. Other content and platform settings are preserved.',
		options: [
			{
				displayName: 'Media URLs',
				name: 'mediaUrls',
				type: 'string',
				default: '',
				description:
					'Comma-separated Blotato media URLs. Leave this field empty to remove all media from the main post.',
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				default: '',
				typeOptions: { rows: 4 },
				description: 'Replacement text for the main post',
			},
		],
	},
	locator('Schedule Slot', 'slotId', 'getPostingSlots', {
		...slots,
		operation: ['replaceTargets', 'delete'],
	}),
	{
		displayName: 'Day (UTC)',
		name: 'day',
		type: 'options',
		required: true,
		default: 'monday',
		displayOptions: { show: create },
		options: weekdays,
	},
	{
		displayName: 'Hour (UTC)',
		name: 'hour',
		type: 'number',
		required: true,
		default: 9,
		typeOptions: { minValue: 0, maxValue: 23 },
		displayOptions: { show: create },
	},
	{
		displayName: 'Minute',
		name: 'minute',
		type: 'number',
		required: true,
		default: 0,
		typeOptions: { minValue: 0, maxValue: 59 },
		displayOptions: { show: create },
	},
	{
		displayName:
			'Include every target you want to keep. Omitted targets will be removed. To change the time, create a new slot.',
		name: 'replaceNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { ...slots, operation: ['replaceTargets'] } },
	},
	{
		displayName: 'Targets',
		name: 'targets',
		type: 'fixedCollection',
		default: {},
		required: true,
		placeholder: 'Add Target',
		typeOptions: { multipleValues: true },
		displayOptions: { show: { ...slots, operation: ['create', 'replaceTargets'] } },
		options: [{ displayName: 'Target', name: 'target', values: [platform, account, subaccount] }],
	},
	{ ...platform, name: 'slotPlatform', displayOptions: { show: next } },
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		default: {},
		placeholder: 'Add Filter',
		displayOptions: { show: next },
		options: [
			{
				...account,
				description:
					'Blotato account ID. Omit to match only slots open to every account on this platform.',
			},
			{
				...subaccount,
				description:
					'Platform ID of a page, channel or location. Omit to match only slots open to every subaccount.',
			},
		],
	},
];
