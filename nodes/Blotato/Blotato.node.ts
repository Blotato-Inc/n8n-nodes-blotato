import type {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	IHttpRequestOptions,
	ResourceMapperFields,
	ResourceMapperField,
	FieldType,
	JsonObject,
} from 'n8n-workflow';
import { NodeConnectionType, NodeOperationError, NodeApiError } from 'n8n-workflow';
import {
	getAccounts,
	getDiscordChannels,
	getGoogleLocations,
	getSlackChannels,
	getSubaccounts,
	getTemplates,
	getYoutubePlaylists,
	lookupError,
} from './SearchFunctions';
import { sendMessage, getReplySources } from './MessageSend';
import { executeInboxRead } from './InboxRead';
import { writeComment } from './CommentWrite';
import { commentProperties, getComments } from './Comments';
import { messageProperties, getMessages } from './Messages';
import { conversationProperties, getConversations } from './Conversations';
import { dmAutomationProperties, executeDmAutomation, getDmAutomations } from './DmAutomations';
import { analyticsProperties, executeAnalytics } from './Analytics';
import { creditProperties, executeCredit } from './Credits';
import { accountField, facebookPageField, accountProperties, executeAccountRead, getPinterestBoards, locatorId } from './Accounts';
import { uploadFileDirectly } from './MediaUpload';
import { discordTarget } from './Discord';
import { telegramOptions, telegramTarget, type TelegramOptions } from './Telegram';
import {
	googleBusinessFields,
	googleBusinessDetails,
	googleBusinessOptions,
	googleBusinessTarget,
	type GoogleBusinessOptions,
} from './GoogleBusiness';
import { postReadProperties } from './PostDescription';
import { executePostRead, getPublishedPosts } from './PostRead';
import { schedulingProperties } from './SchedulingDescription';
import { executeScheduling, getScheduledPosts, getPostingSlots } from './Scheduling';

// Type definitions
type PostContent = {
	text: string;
	mediaUrls: string[];
};

type BlotatoBody =
	| { source: { sourceType: string; text?: string; url?: string }; customInstructions?: string }
	| { templateId: string; inputs: Record<string, unknown>; prompt: string; render: boolean }
	| { url: string }
	| {
			post: {
				accountId: string;
				target: { targetType: string; [key: string]: unknown };
				content: PostContent & { platform: string; additionalPosts?: PostContent[] };
			};
			scheduledTime?: string;
			useNextFreeSlot?: boolean;
	  };

interface TemplateInput {
	name: string;
	label?: string;
	type?: {
		t: 'text' | 'image' | 'boolean' | 'enum' | 'array';
		default?: any;
		values?: string[];
		itemType?: {
			t: 'text' | 'number' | 'boolean' | 'object';
		};
	};
}

interface TemplateData {
	id: string;
	name?: string;
	description?: string;
	inputs?: TemplateInput[];
}


// Constants
const MEDIA_ONLY_THREADS = ['discord', 'telegram'];
const THREAD_SUPPORTED_PLATFORMS = ['twitter', 'threads', 'bluesky', ...MEDIA_ONLY_THREADS];
const SLACK_CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

function splitMediaUrls(value: string, platform: string) {
	// Keep commas inside image transformation URLs when splitting an album.
	const separator = platform === 'telegram' || platform === 'googlebusiness'
		? /,(?=\s*[a-z][a-z0-9+.-]*:\/\/)/i
		: ',';
	return value.split(separator).map((url) => url.trim()).filter(Boolean);
}

function channelField(platform: 'slack' | 'discord'): INodeProperties {
	const slack = platform === 'slack';
	return {
		displayName: 'Channel',
		name: slack ? 'slackChannelId' : 'discordChannelId',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		displayOptions: {
			show: { resource: ['post'], operation: ['create'], platform: [platform] },
		},
		typeOptions: { loadOptionsDependsOn: ['accountId.value'] },
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: 'Select a connected channel',
				typeOptions: { searchListMethod: slack ? 'getSlackChannels' : 'getDiscordChannels' },
			},
			{
				displayName: 'By ID',
				name: 'id',
				type: 'string',
				placeholder: slack ? 'e.g. C0123456789' : 'e.g. 1234567890123456789',
				validation: [
					{
						type: 'regex',
						properties: {
							regex: slack ? SLACK_CHANNEL_ID.source : '^[0-9]+$',
							errorMessage: slack
								? 'Enter a Slack channel ID such as C0123456789'
								: 'Enter a numeric Discord channel ID',
						},
					},
				],
			},
		],
		description: slack
			? 'Connect the channel in Blotato Accounts. For a private channel, invite the Blotato app to the channel first.'
			: 'Choose a text, announcement or forum channel connected in Blotato Accounts',
	};
}

// Binary upload constants
const BINARY_UPLOAD_MAX_SIZE_MB = 15;
const BINARY_UPLOAD_MAX_SIZE_BYTES = BINARY_UPLOAD_MAX_SIZE_MB * 1024 * 1024;

// API endpoint constants
const API_ENDPOINTS = {
	VIDEO_TEMPLATES: '/v2/videos/templates',
	VIDEO_FROM_TEMPLATES: '/v2/videos/from-templates',
	VIDEO_GET: '/v2/videos/creations',
	VIDEO_DELETE: '/v2/videos',
	POST_GET: '/v2/posts',
	SOURCE: '/v2/source-resolutions-v3',
};

// Supported source types for Source API
const SOURCE_TYPES = [
	{ name: 'URL', value: 'url', description: 'YouTube, TikTok, Article, PDF, or Audio URL' },
	{ name: 'Text', value: 'text', description: 'Raw text content with optional AI transformation' },
	{ name: 'AI Research', value: 'perplexity-query', description: 'AI-powered research query' },
];

// Helper function to infer source type from URL
function inferSourceTypeFromUrl(url: string): string {
	const lowerUrl = url.toLowerCase();

	// YouTube
	if (lowerUrl.includes('youtube.com') || lowerUrl.includes('youtu.be')) {
		return 'youtube';
	}

	// TikTok
	if (lowerUrl.includes('tiktok.com')) {
		return 'tiktok';
	}

	// PDF (check extension)
	if (lowerUrl.endsWith('.pdf') || lowerUrl.includes('.pdf?')) {
		return 'pdf';
	}

	// Audio (check common extensions)
	const audioExtensions = ['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac'];
	for (const ext of audioExtensions) {
		if (lowerUrl.endsWith(ext) || lowerUrl.includes(`${ext}?`)) {
			return 'audio';
		}
	}

	// Default to article for any other URL
	return 'article';
}

// Helper function to clean transcript by removing VTT/SRT timestamps and markdown formatting
function cleanTranscript(text: string): string {
	if (!text || typeof text !== 'string') {
		return text;
	}

	// Remove VTT timestamp lines (e.g., "00:00:00.020 --> 00:00:02.780")
	let cleaned = text.replace(/\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[.,]\d{3}/g, '');

	// Remove SRT timestamp lines (e.g., "00:00:00,020 --> 00:00:02,780")
	cleaned = cleaned.replace(/\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/g, '');

	// Remove standalone sequence numbers (lines with just a number, common in SRT)
	cleaned = cleaned.replace(/^\d+\s*$/gm, '');

	// Remove markdown formatting (keep code, links, images, and lists)
	// Remove headers (# ## ### etc.)
	cleaned = cleaned.replace(/^#{1,6}\s+/gm, '');

	// Remove bold (**text** or __text__)
	cleaned = cleaned.replace(/\*\*([^*]+)\*\*/g, '$1');
	cleaned = cleaned.replace(/__([^_]+)__/g, '$1');

	// Remove italic (*text* or _text_) - be careful not to remove underscores in words
	cleaned = cleaned.replace(/\*([^*]+)\*/g, '$1');
	cleaned = cleaned.replace(/(?<!\w)_([^_]+)_(?!\w)/g, '$1');

	// Remove strikethrough (~~text~~)
	cleaned = cleaned.replace(/~~([^~]+)~~/g, '$1');

	// Remove horizontal rules (---, ***, ___)
	cleaned = cleaned.replace(/^[-*_]{3,}\s*$/gm, '');

	// Remove blockquotes (> text)
	cleaned = cleaned.replace(/^>\s*/gm, '');

	// Normalize multiple newlines to single newline
	cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

	// Remove leading/trailing whitespace from each line
	cleaned = cleaned.split('\n').map(line => line.trim()).join('\n');

	// Remove leading/trailing newlines from the entire text
	cleaned = cleaned.trim();

	// Join text that was split across lines into paragraphs
	// Replace single newlines (not double) with spaces to create flowing text
	cleaned = cleaned.replace(/(?<!\n)\n(?!\n)/g, ' ');

	// Clean up any double spaces
	cleaned = cleaned.replace(/\s{2,}/g, ' ');

	return cleaned;
}

// Blotato URLs for hint messages
const BLOTATO_URLS = {
	VIDEO_TEMPLATES: 'https://my.blotato.com/videos/new',
	API_DASHBOARD: 'https://my.blotato.com/api-dashboard',
	MEDIA_REQUIREMENTS: 'https://help.blotato.com/api/media',
	AUTOMATION_TEMPLATES: 'https://help.blotato.com/api/templates',
	BILLING: 'https://my.blotato.com/settings/billing',
};

// Helper functions
function extractTemplateId(param: { value: string } | string): string {
	return typeof param === 'object' ? param.value : param;
}

export class Blotato implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Blotato',
		name: 'blotato',
		icon: { light: 'file:blotato.svg', dark: 'file:blotato.svg' },
		group: ['input'],
		version: [2],
		subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
		description: 'Use Blotato API',
		defaults: {
			name: 'Blotato',
		},
		usableAsTool: true,
		inputs: [NodeConnectionType.Main],
		outputs: [NodeConnectionType.Main],
		credentials: [
			{
				name: 'blotatoApi',
				required: true,
			},
		],
		hints: [
			{
				message: `View all video/carousel templates: <a href="${BLOTATO_URLS.VIDEO_TEMPLATES}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.VIDEO_TEMPLATES}</a><br><br>API Dashboard for debugging: <a href="${BLOTATO_URLS.API_DASHBOARD}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.API_DASHBOARD}</a>`,
				type: 'info',
				displayCondition: '={{$parameter["resource"] === "video" && $parameter["operation"] === "create" && $parameter["templateId"] && $parameter["templateId"].value !== ""}}',
			},
			{
				message: `API Dashboard for debugging: <a href="${BLOTATO_URLS.API_DASHBOARD}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.API_DASHBOARD}</a>`,
				type: 'info',
				displayCondition: '={{$parameter["resource"] === "video" && $parameter["operation"] === "get"}}',
			},
			{
				message: `API Dashboard for debugging: <a href="${BLOTATO_URLS.API_DASHBOARD}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.API_DASHBOARD}</a>`,
				type: 'info',
				displayCondition: '={{$parameter["resource"] === "video" && $parameter["operation"] === "delete"}}',
			},
			{
				message: `View media requirements: <a href="${BLOTATO_URLS.MEDIA_REQUIREMENTS}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.MEDIA_REQUIREMENTS}</a><br><br>API Dashboard for debugging: <a href="${BLOTATO_URLS.API_DASHBOARD}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.API_DASHBOARD}</a>`,
				type: 'info',
				displayCondition: '={{$parameter["resource"] === "media" && $parameter["operation"] === "upload"}}',
			},
			{
				message: `View all automation templates: <a href="${BLOTATO_URLS.AUTOMATION_TEMPLATES}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.AUTOMATION_TEMPLATES}</a><br><br>View all video/carousel templates: <a href="${BLOTATO_URLS.VIDEO_TEMPLATES}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.VIDEO_TEMPLATES}</a><br><br>View media requirements: <a href="${BLOTATO_URLS.MEDIA_REQUIREMENTS}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.MEDIA_REQUIREMENTS}</a><br><br>API Dashboard for debugging: <a href="${BLOTATO_URLS.API_DASHBOARD}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.API_DASHBOARD}</a>`,
				type: 'info',
				displayCondition: '={{$parameter["resource"] === "post"}}',
			},
			{
				message: `API Dashboard for debugging: <a href="${BLOTATO_URLS.API_DASHBOARD}" target="_blank" style="color: #0088cc;">${BLOTATO_URLS.API_DASHBOARD}</a>`,
				type: 'info',
				displayCondition: '={{$parameter["resource"] === "source"}}',
			},
		],
		properties: [
			// ----------------------------------
			//         Top Level Resources
			// ----------------------------------
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Analytics', value: 'analytics' },
					{ name: 'Billing', value: 'billing' },
					{ name: 'Comment', value: 'comment' },
					{ name: 'Conversation', value: 'conversation' },
					{ name: 'DM Automation', value: 'dmAutomation' },
					{
						name: 'Media',
						value: 'media',
					},
					{ name: 'Message', value: 'message' },
					{ name: 'Pinterest Board', value: 'pinterestBoard' },
					{
						name: 'Post',
						value: 'post',
					},
					{ name: 'Published Post', value: 'publishedPost' },
					{ name: 'Schedule Slot', value: 'postingSlot' },
					{ name: 'Scheduled Post', value: 'scheduledPost' },
					{
						name: 'Source',
						value: 'source',
					},
					{ name: 'User', value: 'user' },
					{
						name: 'Video',
						value: 'video',
					},
				],
				default: 'post',
			},

			// ----------------------------------
			//         Operations
			// ----------------------------------

			...schedulingProperties,
			...accountProperties,
			...analyticsProperties,
			...commentProperties,
			...conversationProperties,
			...creditProperties,
			...dmAutomationProperties,
			...messageProperties,

			// ------------- source --------------

			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['source'],
					},
				},
				options: [
					{
						name: 'Create',
						value: 'create',
						description: 'Submit a source for content extraction (YouTube, TikTok, article, PDF, etc.)',
						action: 'Create source',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Get the extracted content by source ID',
						action: 'Get source',
					},
				],
				default: 'create',
			},

			// Source Type selection
			{
				displayName: 'Source Type',
				name: 'sourceType',
				type: 'options',
				options: SOURCE_TYPES,
				default: 'url',
				required: true,
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['create'],
					},
				},
				description: 'The type of source to extract content from',
			},

			// URL field for URL source type
			{
				displayName: 'URL',
				name: 'sourceUrl',
				type: 'string',
				required: true,
				validateType: 'url',
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['create'],
						sourceType: ['url'],
					},
				},
				default: '',
				placeholder: 'e.g. https://www.youtube.com/watch?v=...',
				description: 'YouTube, TikTok, Article, PDF, or Audio URL. The type will be auto-detected.',
			},

			// Text field for text source type
			{
				displayName: 'Text',
				name: 'sourceText',
				type: 'string',
				typeOptions: {
					rows: 6,
				},
				required: true,
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['create'],
						sourceType: ['text'],
					},
				},
				default: '',
				placeholder: 'Enter your text content here...',
				description: 'The raw text content to transform',
			},

			// Query field for AI Research source type
			{
				displayName: 'Query',
				name: 'sourceQuery',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				required: true,
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['create'],
						sourceType: ['perplexity-query'],
					},
				},
				default: '',
				placeholder: 'e.g. What are the latest trends in AI?',
				description: 'The search query for AI Research',
			},

			// Optional Instructions field for all source types
			{
				displayName: 'Optional Instructions',
				name: 'customInstructions',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['create'],
					},
				},
				default: '',
				placeholder: 'e.g. summarize in 5 detailed bullet points for an instagram carousel... leave this blank if you only want the raw source content.',
				description: 'AI instructions to transform the extracted content (e.g., summarize, translate, reformat)',
			},

			// Source ID for Get operation
			{
				displayName: 'Source ID',
				name: 'sourceId',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['get'],
					},
				},
				default: '',
				placeholder: 'e.g. 123e4567-e89b-12d3-a456-426614174000',
				description: 'The ID of the source resolution to retrieve',
			},

			// Clean Transcript option for Get operation
			{
				displayName: 'Clean Transcript',
				name: 'cleanTranscript',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						resource: ['source'],
						operation: ['get'],
					},
				},
				description: 'Whether to remove timestamps and clean up the transcript for YouTube/TikTok/Audio sources. Makes the text easier to use for content repurposing.',
			},

			// ------------- video --------------

			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['video'],
					},
				},
				options: [
					{
						name: 'Create Visual',
						value: 'create',
						description: 'Create a visual from a template. Generating AI images or videos uses Blotato credits.',
						action: 'Create visual',
					},
					{
						name: 'Get Visual',
						value: 'get',
						description: 'Get a visual by ID',
						action: 'Get visual',
					},
					{
						name: 'Delete',
						value: 'delete',
						description: 'Delete a video by ID',
						action: 'Delete video',
					},
				],
				default: 'create',
			},

			{
				displayName:
					'Templates that generate AI images or videos use Blotato credits. Check Billing → Get Credit Balance before running.',
				name: 'visualCreditNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { resource: ['video'], operation: ['create'] } },
			},

			// Template selection
			{
				displayName: 'Template',
				name: 'templateId',
				type: 'resourceLocator',
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select a template',
						typeOptions: {
							searchListMethod: 'getTemplates',
							searchable: true,
						},
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. template_123',
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^[a-zA-Z0-9_-]+$',
									errorMessage: 'Not a valid template ID',
								},
							},
						],
					},
				],
				default: { mode: 'list', value: '' },
				required: true,
				displayOptions: {
					show: {
						resource: ['video'],
						operation: ['create'],
					},
				},
				description: 'The template to use to create the video',
			},

			// Prompt for template generation
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: {
					rows: 4,
				},
				default: '',
				placeholder: 'e.g. Regenerate this visual for a beginner audience',
				displayOptions: {
					show: {
						resource: ['video'],
						operation: ['create'],
					},
				},
				description: 'New prompt to generate template with',
			},

			// Template inputs - using Resource Mapper for dynamic fields
			{
				displayName: 'Template Inputs',
				name: 'templateInputs',
				type: 'resourceMapper',
				noDataExpression: true,
				default: {
					mappingMode: 'defineBelow',
					value: {},
				},
				required: true,
				displayOptions: {
					show: {
						resource: ['video'],
						operation: ['create'],
					},
				},
				typeOptions: {
					loadOptionsDependsOn: ['templateId.value'],
					resourceMapper: {
						resourceMapperMethod: 'getTemplateInputSchema',
						mode: 'map',
						fieldWords: {
							singular: 'input',
							plural: 'inputs',
						},
						addAllFields: true,
						multiKeyMatch: false,
					},
				},
				description: 'Map the input fields required by the selected template',
			},

			// Video ID for Get and Delete operations
			{
				displayName: 'Video ID',
				name: 'videoId',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						resource: ['video'],
						operation: ['get', 'delete'],
					},
				},
				default: '',
				placeholder: 'e.g. 123e4567-e89b-12d3-a456-426614174000',
				description: 'The ID of the video',
			},

			// ------------- media --------------

			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['media'],
					},
				},
				options: [
					{
						name: 'Upload',
						value: 'upload',
						description: 'Upload a public URL or up to 15 MB of binary data',
						action: 'Upload media',
					},
					{
						name: 'Presigned Upload (Local Files)',
						value: 'uploadFile',
						description: 'Upload a binary file up to your plan limit and return its public URL',
						action: 'Upload a local file using a presigned URL',
					},
				],
				default: 'upload',
			},

			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				required: true,
				default: 'data',
				displayOptions: { show: { resource: ['media'], operation: ['uploadFile'] } },
				description: 'Field containing the image or video to upload. The uploaded file will have a public URL.',
			},
			{
				displayName: 'Options',
				name: 'uploadOptions',
				type: 'collection',
				default: {},
				placeholder: 'Add Option',
				displayOptions: { show: { resource: ['media'], operation: ['uploadFile'] } },
				options: [
					{
						displayName: 'File Name',
						name: 'fileName',
						type: 'string',
						default: '',
						placeholder: 'e.g. product-demo.mp4',
						description: 'Override the incoming file name. Include an extension matching the file type.',
					},
				],
			},

			// upload media
			// Use Binary Data toggle
			{
				displayName: 'Use Binary Data',
				name: 'useBinaryData',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['media'],
						operation: ['upload'],
					},
				},
				description: `Whether to use binary data up to ${BINARY_UPLOAD_MAX_SIZE_MB} MB instead of a public URL. For larger files choose Presigned Upload (Local Files).`,
			},

			// Media URL field
			{
				displayName: 'Media URL',
				name: 'mediaUrl',
				type: 'string',
				default: '',
				validateType: 'url',
				displayOptions: {
					show: {
						resource: ['media'],
						operation: ['upload'],
						useBinaryData: [false],
					},
				},
				description: 'Public URL of image or video',
			},

			// Binary property field
			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				displayOptions: {
					show: {
						resource: ['media'],
						operation: ['upload'],
						useBinaryData: [true],
					},
				},
				description: 'Name of the binary property which contains the media to upload',
			},

			// ------------- post --------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['post'],
					},
				},
				options: [
					{
						name: 'Create',
						value: 'create',
						description: 'Create post',
						action: 'Create post',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'List scheduled, published and failed posts in a time window',
						action: 'Get many posts',
					},
					{
						name: 'Get Status',
						value: 'get',
						description: 'Get post status by submission ID',
						action: 'Get post status',
					},
				],
				default: 'create',
			},

			...postReadProperties,

			// Post Submission ID for Get Status
			{
				displayName: 'Post Submission ID',
				name: 'postSubmissionId',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['get'],
					},
				},
				default: '',
				placeholder: 'e.g. 123e4567-e89b-12d3-a456-426614174000',
				description: 'The ID of the post submission to check',
			},

			// platform
			{
				displayName: 'Platform',
				name: 'platform',
				type: 'options',
				options: [
					{ name: 'Bluesky', value: 'bluesky' },
					{ name: 'Discord', value: 'discord' },
					{ name: 'Facebook', value: 'facebook' },
					{ name: 'Google Business', value: 'googlebusiness' },
					{ name: 'Instagram', value: 'instagram' },
					{ name: 'LinkedIn', value: 'linkedin' },
					{ name: 'Pinterest', value: 'pinterest' },
					{ name: 'Slack', value: 'slack' },
					{ name: 'Telegram', value: 'telegram' },
					{ name: 'Threads', value: 'threads' },
					{ name: 'TikTok', value: 'tiktok' },
					{ name: 'Twitter', value: 'twitter' },
					{ name: 'YouTube', value: 'youtube' },
				],
				default: 'instagram',
				description: 'Social media platform',
				required: true,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
					},
				},
			},

			{
				...accountField,
				displayOptions: { show: { resource: ['post'], operation: ['create'] } },
			},
			{
				...accountField,
				displayOptions: { show: { resource: ['pinterestBoard'], operation: ['getAll'] } },
			},

			channelField('slack'),
			channelField('discord'),
			...googleBusinessFields,

			// post.content.text
			{
				displayName: 'Text',
				name: 'postContentText',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				default: '',
				required: true,
				displayOptions: {
					hide: { platform: ['slack', ...MEDIA_ONLY_THREADS] },
					show: {
						resource: ['post'],
						operation: ['create'],
					},
				},
				description: 'The main text for your post',
			},
			{
				displayName: 'Text',
				name: 'postContentText',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				displayOptions: {
					show: { resource: ['post'], operation: ['create'], platform: ['slack', ...MEDIA_ONLY_THREADS] },
				},
				description: 'Add text or attach media. Discord and Telegram support images and videos. Slack supports images only.',
			},

			// post.content.mediaUrls
			...googleBusinessDetails,
			{
				displayName: 'Media URLs',
				name: 'postContentMediaUrls',
				type: 'string',
				default: '',
				displayOptions: {
					hide: { platform: ['googlebusiness'] },
					show: {
						resource: ['post'],
						operation: ['create'],
					},
				},
				description: 'Comma-separated list of media URLs',
				placeholder:
					'https://database.blotato.com/image1.jpg, https://database.blotato.com/image2.jpg',
			},

			{
				displayName: 'Forum or Thread Title',
				name: 'discordTitle',
				type: 'string',
				default: '',
				placeholder: 'Required for forum posts',
				displayOptions: {
					show: { resource: ['post'], operation: ['create'], platform: ['discord'] },
				},
				description:
					'Name the forum post or the thread for your replies. Up to 100 characters. Leave blank in a text or announcement channel to use the default thread name.',
			},

			// Schedule Next Free Slot
			{
				displayName: 'Schedule Next Free Slot',
				name: 'useNextFreeSlot',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
					},
				},
				description: 'Whether to use the next free slot for this account. Leave Scheduled Time empty when enabled.',
			},

			// Thread input method toggle
			{
				displayName: 'Thread (Optional)',
				name: 'threadInputMethod',
				type: 'options',
				options: [
					{
						name: 'Manual',
						value: 'manual',
						description: 'Add each post manually',
					},
					{
						name: 'From Data',
						value: 'array',
						description: 'Use array data from previous node',
					},
				],
				default: 'manual',
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: THREAD_SUPPORTED_PLATFORMS,
					},
				},
				description: 'Choose how to create a long-form thread',
			},

			// post.content.additionalPosts (manual method)
			{
				displayName: 'Thread Posts',
				name: 'postContentAdditionalPosts',
				placeholder: 'Add Thread',
				type: 'fixedCollection',
				typeOptions: {
					multipleValues: true,
				},
				default: {},
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: THREAD_SUPPORTED_PLATFORMS,
						threadInputMethod: ['manual'],
					},
				},
				options: [
					{
						name: 'posts',
						displayName: 'Posts',
						values: [
							{
								displayName: 'Text',
								name: 'text',
								type: 'string',
								typeOptions: {
									rows: 3,
								},
								default: '',
								description: 'Text content of additional thread',
								required: true,
								displayOptions: { hide: { '/platform': MEDIA_ONLY_THREADS } },
							},
							{
								displayName: 'Text',
								name: 'text',
								type: 'string',
								typeOptions: { rows: 3 },
								default: '',
								displayOptions: { show: { '/platform': MEDIA_ONLY_THREADS } },
								description: 'Add text or attach at least one image or video',
							},
							{
								displayName: 'Media URLs (Optional)',
								name: 'mediaUrls',
								type: 'string',
								default: '',
								description: 'Comma-separated list of media URLs',
								placeholder:
									'https://database.blotato.com/image1.jpg, https://database.blotato.com/image2.jpg',
							},
						],
					},
				],
			},

			// Thread posts array input (array method)
			{
				displayName: 'Thread Posts',
				name: 'threadPostsArray',
				type: 'string',
				default: '[]',
				description:
					'Array of posts with "text" and optional "mediaUrls" (array of strings). Discord and Telegram allow media without text.',
				placeholder: '[{"text": "Post 1", "mediaUrls": []}, {"text": "Post 2", "mediaUrls": []}]',
				hint: 'Correct format: [{"text": "Post 1", "mediaUrls": []}, {"text": "Post 2", "mediaUrls": []}]',
				validateType: 'array',
				ignoreValidationDuringExecution: true,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: THREAD_SUPPORTED_PLATFORMS,
						threadInputMethod: ['array'],
					},
				},
			},

			// post.target - tiktok
			{
				displayName: 'Privacy Level',
				name: 'postCreateTiktokOptionPrivacyLevel',
				type: 'options',
				default: 'PUBLIC_TO_EVERYONE',
				options: [
					{
						name: 'Self Only',
						value: 'SELF_ONLY',
					},
					{
						name: 'Public to Everyone',
						value: 'PUBLIC_TO_EVERYONE',
					},
					{
						name: 'Mutual Follow Friends',
						value: 'MUTUAL_FOLLOW_FRIENDS',
					},
					{
						name: 'Follower of Creator',
						value: 'FOLLOWER_OF_CREATOR',
					},
				],
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
				},
				description: 'Set the privacy level for the TikTok post',
			},
			{
				displayName: 'Slideshow Title',
				name: 'postCreateTiktokOptionTitle',
				type: 'string',
				default: '',
				typeOptions: {
					maxLength: 90,
				},
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
				},
				description: 'Title for TikTok slideshow, less than 90 characters. Defaults to first 90 characters of the \'text\' field.',
				hint: 'Applies to TikTok slideshows only.',
			},
			{
				displayName: 'Post As Draft',
				name: 'postCreateTiktokOptionIsDraft',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
				},
				description: 'Whether to post a DRAFT video/slideshow. It will go to your TikTok Inbox > System Notifications. Finalize your publishing options in the TikTok app.',
				hint: 'Open Inbox → System Notifications in TikTok to finish publishing the draft.',
			},
			{
				displayName: 'Disable Comments',
				name: 'postCreateTiktokOptionDisabledComments',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether to disable comments on this post',
			},
			{
				displayName: 'Disable Duet',
				name: 'postCreateTiktokOptionDisabledDuet',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether to disable duet for this post',
			},
			{
				displayName: 'Disable Stitch',
				name: 'postCreateTiktokOptionDisabledStitch',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether to disable stitch for this post',
			},
			{
				displayName: 'Is Branded Content',
				name: 'postCreateTiktokOptionIsBrandedContent',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether this post contains branded content',
			},
			{
				displayName: 'Is Your Brand',
				name: 'postCreateTiktokOptionIsYourBrand',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether this post is about your own brand',
			},
			{
				displayName: 'Is AI Generated',
				name: 'postCreateTiktokOptionIsAiGenerated',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether this content is AI generated',
			},
			{
				displayName: 'Auto Add Music',
				name: 'postCreateTiktokOptionAutoAddMusic',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['tiktok'],
					},
					hide: {
						postCreateTiktokOptionIsDraft: [true],
					},
				},
				description: 'Whether to automatically add music. Only works for TikTok slideshows.',
			},

			// post.target - facebook
			{
				...facebookPageField,
				displayOptions: { show: { resource: ['post'], operation: ['create'], platform: ['facebook'] } },
			},

			// post.target - pinterest
			{
				displayName: 'Pinterest Board',
				name: 'pinterestBoardId',
				type: 'resourceLocator',
				typeOptions: { loadOptionsDependsOn: ['accountId.value'] },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select a Pinterest board',
						typeOptions: { searchListMethod: 'getPinterestBoards', searchable: true },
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
									errorMessage: 'Not a valid Pinterest Board ID (only numbers)',
								},
							},
						],
					},
				],
				default: { mode: 'list', value: '' },
				required: true,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['pinterest'],
					},
				},
				description:
					'Select a board owned by the chosen Pinterest account or enter a board ID',
			},
			{
				displayName: 'Pin Title (Optional)',
				name: 'postCreatePinterestOptionTitle',
				type: 'string',
				default: '',
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['pinterest'],
					},
				},
				description: 'Optional title for the Pinterest pin',
			},

			// post.target - youtube
			{
				displayName: 'Video Title',
				name: 'postCreateYoutubeOptionTitle',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['youtube'],
					},
				},
				description: 'Title of the YouTube video',
			},
			{
				displayName: 'Privacy Status',
				name: 'postCreateYoutubeOptionPrivacyStatus',
				type: 'options',
				default: 'public',
				options: [
					{
						name: 'Public',
						value: 'public',
					},
					{
						name: 'Private',
						value: 'private',
					},
					{
						name: 'Unlisted',
						value: 'unlisted',
					},
				],
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['youtube'],
					},
				},
				description: 'Privacy setting for the YouTube video',
			},
			{
				displayName: 'Notify Subscribers',
				name: 'postCreateYoutubeOptionShouldNotifySubscribers',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['youtube'],
					},
				},
				description: 'Whether to notify subscribers about this video',
			},
			{
				displayName: 'Made for Kids',
				name: 'postCreateYoutubeOptionMadeForKids',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['youtube'],
					},
				},
				description: 'Whether this video is made for kids',
			},
			{
				displayName: 'Contains Synthetic Media',
				name: 'postCreateYoutubeOptionContainsSyntheticMedia',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
						platform: ['youtube'],
					},
				},
				description: 'Whether the media contains synthetic content, such as AI images, AI videos, or AI avatars',
			},

			// Options collection - placed last so users see required fields first
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['post'],
						operation: ['create'],
					},
				},
				options: [
					...googleBusinessOptions,
					...telegramOptions,
					{
						displayName: 'Alt Text',
						name: 'instagramAltText',
						type: 'string',
						default: '',
						displayOptions: {
							show: {
								'/platform': ['instagram'],
							},
						},
						description:
							'Alternative text for accessibility. Only supported on single images or carousel images (max 2200 characters).',
					},
					{
						displayName: 'Audio Name',
						name: 'instagramAudioName',
						type: 'string',
						default: '',
						typeOptions: {
							minLength: 1,
							maxLength: 2200,
						},
						displayOptions: {
							show: {
								'/platform': ['instagram'],
							},
						},
						description: 'For Reels only. Name of the audio of your Reels media. You can only rename once, either while creating a reel or after from the audio page.',
						placeholder: 'My Custom Audio Name',
					},
					{
						displayName: 'Collaborators',
						name: 'instagramCollaborators',
						type: 'string',
						default: '',
						displayOptions: {
							show: {
								'/platform': ['instagram'],
							},
						},
						description: 'Comma-separated list of Instagram usernames to add as collaborators (min: 1, max: 3)',
						placeholder: 'username1, username2, username3',
					},
					{
						displayName: 'Cover Image URL',
						name: 'instagramCoverImageUrl',
						type: 'string',
						default: '',
						validateType: 'url',
						displayOptions: {
							show: {
								'/platform': ['instagram'],
							},
						},
						description:
							'URL of cover image for Instagram Reels. Can be any publicly accessible URL. Max 8MB. Only applies to reels.',
					},
					{
						displayName: 'Image Cover Index',
						name: 'imageCoverIndex',
						type: 'number',
						default: 0,
						typeOptions: {
							minValue: 0,
						},
						displayOptions: {
							show: {
								'/platform': ['tiktok'],
							},
							hide: {
								'/postCreateTiktokOptionIsDraft': [true],
							},
						},
						description: 'Only applies to TikTok slideshows with multiple images. The index of the image to use as thumbnail cover (starts at 0).',
						hint: 'Only applies to TikTok slideshows with multiple images. The index of the image to use as thumbnail cover (starts at 0).',
					},
					{
						displayName: 'Link Preview',
						name: 'facebookLink',
						type: 'string',
						default: '',
						validateType: 'url',
						displayOptions: {
							show: {
								'/platform': ['facebook'],
							},
						},
						description: 'URL to attach as a link preview to the Facebook post',
					},
					{
						displayName: 'LinkedIn Page',
						name: 'linkedinPageId',
						type: 'resourceLocator',
						modes: [
							{
								displayName: 'From List',
								name: 'list',
								type: 'list',
								placeholder: 'Select a LinkedIn Page',
								typeOptions: {
									searchListMethod: 'getSubaccounts',
								},
							},
							{
								displayName: 'By ID',
								name: 'id',
								type: 'string',
								placeholder: 'e.g. 104410867',
								validation: [
									{
										type: 'regex',
										properties: {
											regex: '^[0-9]+$',
											errorMessage: 'Not a valid LinkedIn Page ID (only numbers)',
										},
									},
								],
							},
						],
						default: '',
						displayOptions: {
							show: {
								'/platform': ['linkedin'],
							},
						},
						description: 'Post to a LinkedIn Company Page instead of your personal profile',
					},
					{
						displayName: 'Media Type',
						name: 'facebookMediaType',
						type: 'options',
						default: 'reel',
						options: [
							{
								name: 'Reel',
								value: 'reel',
							},
							{
								name: 'Story',
								value: 'story',
							},
							{
								name: 'Video (Legacy)',
								value: 'video',
							},
						],
						displayOptions: {
							show: {
								'/platform': ['facebook'],
							},
						},
						description:
							'Choose Reel for new videos or Story for one image or video. Video (Legacy) is for older workflows. Omit Media Type for text or image feed posts.',
					},
					{
						displayName: 'Media Type',
						name: 'instagramMediaType',
						type: 'options',
						default: 'reel',
						options: [
							{
								name: 'Reel',
								value: 'reel',
							},
							{
								name: 'Story',
								value: 'story',
							},
						],
						displayOptions: {
							show: {
								'/platform': ['instagram'],
							},
						},
						description:
							'Type of Instagram video post - reel or story. Only applies for video posts. Ignored for image-only posts.',
					},
					{
						displayName: 'Pinterest Alt Text',
						name: 'pinterestAltText',
						type: 'string',
						default: '',
						displayOptions: {
							show: {
								'/platform': ['pinterest'],
							},
						},
						description: 'Alternative text for accessibility',
					},
					{
						displayName: 'Pinterest Link',
						name: 'pinterestLink',
						type: 'string',
						default: '',
						validateType: 'url',
						displayOptions: {
							show: {
								'/platform': ['pinterest'],
							},
						},
						description: 'URL the pin should link to',
					},
					{
						displayName: 'Playlist Names or IDs',
						name: 'youtubePlaylistIds',
						type: 'multiOptions',
						default: [],
						displayOptions: { show: { '/platform': ['youtube'] } },
						typeOptions: {
							loadOptionsMethod: 'getYoutubePlaylists',
							loadOptionsDependsOn: ['accountId.value'],
						},
						description:
							'Add the video to up to five playlists on the selected channel. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Reply Control',
						name: 'threadsReplyControl',
						type: 'options',
						default: 'everyone',
						options: [
							{
								name: 'Everyone',
								value: 'everyone',
							},
							{
								name: 'Accounts You Follow',
								value: 'accounts_you_follow',
							},
							{
								name: 'Mentioned Only',
								value: 'mentioned_only',
							},
						],
						displayOptions: {
							show: {
								'/platform': ['threads'],
							},
						},
						description: 'Control who can reply to your Threads post',
					},
					{
						displayName: 'Scheduled Time',
						name: 'scheduledTime',
						type: 'dateTime',
						default: '',
						description:
							'Schedule the post for a future time. For example: "2024-12-31T23:59:59Z" for UTC time.',
					},
					{
						displayName: 'Thumbnail URL',
						name: 'youtubeThumbnailUrl',
						type: 'string',
						default: '',
						placeholder: 'https://example.com/thumbnail.jpg',
						displayOptions: { show: { '/platform': ['youtube'] } },
						description:
							'Public URL of a JPEG or PNG image up to 2 MB. The verified YouTube channel must have custom thumbnails enabled.',
					},
					{
						displayName: 'Trial Reel',
						name: 'instagramTrialReel',
						type: 'options',
						default: 'off',
						displayOptions: { show: { '/platform': ['instagram'] } },
						description:
							'Show one Reel video to non-followers first. Choose how to share it with followers later.',
						options: [
							{ name: 'Off', value: 'off', description: 'Publish normally' },
							{
								name: 'Manual',
								value: 'MANUAL',
								description: 'You decide when to share the Reel with followers',
							},
							{
								name: 'Automatic',
								value: 'SS_PERFORMANCE',
								description: 'Instagram decides based on the performance of the Reel',
							},
						],
					},
					{
						displayName: 'Video Cover Timestamp',
						name: 'videoCoverTimestamp',
						type: 'number',
						default: 0,
						typeOptions: {
							minValue: 0,
							numberPrecision: 2,
						},
						displayOptions: {
							show: {
								'/platform': ['tiktok'],
							},
							hide: {
								'/postCreateTiktokOptionIsDraft': [true],
							},
						},
						description: 'Only applies to TikTok videos. Location in milliseconds of video to be used as thumbnail cover. Must be whole number (1000 for 1 second). If not provided, the frame at 0 milliseconds will be used.',
						hint: 'Enter whole milliseconds to select the cover frame. Use 1000 for one second or 0 for the first frame.',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: { getYoutubePlaylists },
		listSearch: {
			getComments,
			getConversations,
			getDmAutomations,
			getMessages,
			getReplySources,
			getPinterestBoards,
			getPublishedPosts,
			getScheduledPosts,
			getPostingSlots,
			getAccounts,
			getDiscordChannels,
			getGoogleLocations,
			getSlackChannels,
			getSubaccounts,
			getTemplates,
		},
		resourceMapping: {
			async getTemplateInputSchema(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
				const templateIdParam = this.getNodeParameter('templateId', 0) as { value: string } | string;
				const templateId = extractTemplateId(templateIdParam);

				if (!templateId) {
					return {
						fields: [],
					};
				}

				try {
					// Call API to get template details including inputs
					const credentials = await this.getCredentials('blotatoApi');
					const options: IHttpRequestOptions = {
						method: 'GET',
						url: `${credentials.server}${API_ENDPOINTS.VIDEO_TEMPLATES}`,
						qs: {
							id: templateId,
							fields: 'id,name,description,inputs'
						},
						json: true,
					};

					const responseData = await this.helpers.httpRequestWithAuthentication.call(
						this,
						'blotatoApi',
						options,
					);

					// Parse the response (httpRequestWithAuthentication returns parsed JSON)
					const templatesData = typeof responseData === 'string' ? JSON.parse(responseData) : responseData;

					// The API returns an array of templates when filtered by ID
					const templates = templatesData.items || templatesData;
					const templateData: TemplateData = Array.isArray(templates) ? templates[0] : templates;

					if (!templateData) {
						return {
							fields: [
								{
									id: 'error',
									displayName: `Template not found: ${templateId}`,
									required: false,
									defaultMatch: false,
									type: 'string',
									display: true,
									canBeUsedToMatch: false,
								},
							],
						};
					}

					if (!templateData.inputs || !Array.isArray(templateData.inputs)) {
						return {
							fields: [],
						};
					}

					// Convert template inputs to Resource Mapper schema format
					const fields: ResourceMapperField[] = [];
					const inputs: TemplateInput[] = templateData.inputs;

					// Inputs is an array of input definitions
					for (const input of inputs) {
						// Determine the n8n field type based on the template input type
						let fieldType: FieldType = 'string';

						if (input.type) {
							switch (input.type.t) {
								case 'text':
								case 'image':
									fieldType = 'string';
									break;
								case 'boolean':
									fieldType = 'boolean';
									break;
								case 'enum':
									fieldType = 'options';
									break;
								case 'array':
									// For arrays, we'll use string type and expect JSON input
									fieldType = 'string' as FieldType;
									break;
								default:
									fieldType = 'string';
							}
						}

						// Determine if field is required first
						// Field is optional if it has a 'default' property (even if empty string), required if no default property
						const isRequired = !input.type || !('default' in input.type);

						// Build the display name with required/optional indicator
						let displayName = input.label || input.name;

						// Add required indicator only
						if (isRequired) {
							// Required fields get an asterisk at the end
							displayName += ' *';
						}
						// Optional fields no longer get the (Optional) prefix

						// Add format hints
						if (input.type?.t === 'array') {
							// Check the itemType to determine array content type
							if (input.type.itemType?.t === 'number') {
								// Array of numbers
								displayName += ` (e.g. [1, 2])`;
							} else if (input.type.itemType?.t === 'boolean') {
								// Array of booleans
								displayName += ` (e.g. [true, false])`;
							} else if (input.type.itemType?.t === 'object') {
								// Array of objects
								displayName += ` (e.g. [{"key": "value"}])`;
							} else {
								// Default to array of strings (covers text, image, enum, etc.)
								displayName += ` (e.g. ["item 1", "item 2"])`;
							}
						} else if (input.type?.t === 'image') {
							// For image/URL fields
							displayName += ` (publicly accessible URL)`;
						}

						const field: ResourceMapperField = {
							id: input.name,
							displayName: displayName,
							required: isRequired,
							defaultMatch: false,
							type: fieldType,
							display: true,
							canBeUsedToMatch: false,
						};

						// For enum types, add the options
						if (input.type?.t === 'enum' && input.type.values) {
							field.options = input.type.values.map((value: string) => ({
								name: value.charAt(0).toUpperCase() + value.slice(1),
								value: value,
							}));
						}

						fields.push(field);
					}

					// Sort fields: required fields first, optional fields second
					fields.sort((a, b) => {
						// Required fields (true) should come before optional fields (false)
						if (a.required && !b.required) return -1;
						if (!a.required && b.required) return 1;
						return 0; // Keep original order for fields with same required status
					});

					return { fields };
				} catch (error) {
					throw lookupError(this, error, 'template inputs');
				}
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const inputItems = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const discordForums = new Map<string, Set<string>>();

		for (let i = 0; i < inputItems.length; i++) {
			const resource = this.getNodeParameter('resource', i);
			const operation = this.getNodeParameter('operation', i);

			if (resource === 'media' && operation === 'uploadFile') {
				const json = await uploadFileDirectly.call(this, i);
				returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'publishedPost' || (resource === 'post' && operation === 'getAll')) {
				const results = await executePostRead.call(this, resource, operation as string, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'message' && operation === 'send') {
				const json = await sendMessage.call(this, i);
				returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'comment' && (operation === 'create' || operation === 'reply')) {
				const json = await writeComment.call(this, operation, i);
				returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'billing') {
				const json = await executeCredit.call(this, operation as string, i);
				returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'analytics') {
				const results = await executeAnalytics.call(this, operation as string, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'dmAutomation') {
				const results = await executeDmAutomation.call(this, operation as string, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'comment' || resource === 'conversation' || resource === 'message') {
				const results = await executeInboxRead.call(this, resource, operation as string, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'pinterestBoard' || resource === 'user') {
				const results = await executeAccountRead.call(this, resource, operation as string, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			if (resource === 'scheduledPost' || resource === 'postingSlot') {
				const results = await executeScheduling.call(this, resource, operation as string, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
				continue;
			}

			const options: Omit<IHttpRequestOptions, 'body'> & { body?: BlotatoBody } = {
				url: '', // Will be set based on resource/operation
			};

			if (resource === 'source') {
				options.json = true;

				if (operation === 'create') {
					options.method = 'POST';
					options.url = API_ENDPOINTS.SOURCE;

					const sourceType = this.getNodeParameter('sourceType', i) as string;
					const customInstructions = this.getNodeParameter('customInstructions', i, '') as string;

					// Build the request body based on source type
					if (sourceType === 'text') {
						const sourceText = this.getNodeParameter('sourceText', i) as string;
						if (!sourceText) {
							throw new NodeOperationError(
								this.getNode(),
								'Text content is required for text source type',
								{ itemIndex: i },
							);
						}
						options.body = {
							source: {
								sourceType,
								text: sourceText,
							},
						};
					} else if (sourceType === 'perplexity-query') {
						const sourceQuery = this.getNodeParameter('sourceQuery', i) as string;
						if (!sourceQuery) {
							throw new NodeOperationError(
								this.getNode(),
								'Query is required for AI Research source type',
								{ itemIndex: i },
							);
						}
						options.body = {
							source: {
								sourceType,
								text: sourceQuery,
							},
						};
					} else {
						// URL source type - auto-detect the actual type from URL
						const sourceUrl = this.getNodeParameter('sourceUrl', i) as string;
						if (!sourceUrl) {
							throw new NodeOperationError(
								this.getNode(),
								'URL is required',
								{ itemIndex: i },
							);
						}

						// Infer the actual source type from the URL
						const inferredType = inferSourceTypeFromUrl(sourceUrl);

						options.body = {
							source: {
								sourceType: inferredType,
								url: sourceUrl,
							},
						};
					}

					// Add customInstructions if provided (top-level field)
					if (customInstructions) {
						options.body.customInstructions = customInstructions;
					}
				} else if (operation === 'get') {
					const sourceId = this.getNodeParameter('sourceId', i) as string;

					if (!sourceId) {
						throw new NodeOperationError(
							this.getNode(),
							'Source ID is required',
							{ itemIndex: i },
						);
					}

					options.method = 'GET';
					options.url = `${API_ENDPOINTS.SOURCE}/${sourceId}`;
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Operation "${operation}" is not supported for resource "source".`,
						{ itemIndex: i },
					);
				}
			} else if (resource === 'video') {
				options.json = true;

				if (operation === 'create') {
					options.method = 'POST';
					options.url = API_ENDPOINTS.VIDEO_FROM_TEMPLATES;
					const templateIdParam = this.getNodeParameter('templateId', i) as { value: string } | string;
					const templateId = extractTemplateId(templateIdParam);

					// Get the template inputs from Resource Mapper
					const templateInputsData = this.getNodeParameter('templateInputs', i) as {
						mappingMode?: string;
						value?: Record<string, any>;
					};

					let inputs: Record<string, any> = {};

					// Handle Resource Mapper data format
					if (templateInputsData && templateInputsData.value) {
						inputs = templateInputsData.value;

						// Parse JSON strings for array-type inputs with improved error handling
						for (const [key, value] of Object.entries(inputs)) {
							if (typeof value === 'string') {
								const trimmedValue = value.trim();
								if (trimmedValue.startsWith('[') || trimmedValue.startsWith('{')) {
									try {
										inputs[key] = JSON.parse(trimmedValue);
									} catch (error) {
										// Log warning but keep as string if parsing fails
										this.logger.warn(
											`Failed to parse JSON for field '${key}': ${error instanceof Error ? error.message : 'Unknown error'}`,
										);
									}
								}
							}
						}
					}

					const prompt = this.getNodeParameter('prompt', i, '') as string;

					options.body = {
						templateId,
						inputs,
						prompt,
						render: true, // Auto-render the visual
					};
				} else if (operation === 'get') {
					const videoId = this.getNodeParameter('videoId', i) as string;

					if (!videoId) {
						throw new NodeOperationError(
							this.getNode(),
							'Video ID is required',
							{ itemIndex: i },
						);
					}

					options.method = 'GET';
					options.url = `${API_ENDPOINTS.VIDEO_GET}/${videoId}`;
				} else if (operation === 'delete') {
					const videoId = this.getNodeParameter('videoId', i) as string;

					if (!videoId) {
						throw new NodeOperationError(
							this.getNode(),
							'Video ID is required',
							{ itemIndex: i },
						);
					}

					options.method = 'DELETE';
					options.url = `${API_ENDPOINTS.VIDEO_DELETE}/${videoId}`;
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Operation "${operation}" is not supported for resource "video".`,
						{ itemIndex: i },
					);
				}
			} else if (resource === 'media') {
				options.json = true;
				options.method = 'POST';
				options.url = '/v2/media';

				if (operation === 'upload') {
					const useBinaryData = this.getNodeParameter('useBinaryData', i) as boolean;

					if (useBinaryData) {
						// Handle binary data upload
						const binaryPropertyName = this.getNodeParameter('binaryPropertyName', i) as string;
						const binaryData = this.helpers.assertBinaryData(i, binaryPropertyName);

						// Convert binary data to data URI
						const dataBuffer = await this.helpers.getBinaryDataBuffer(i, binaryPropertyName);

						if (dataBuffer.length > BINARY_UPLOAD_MAX_SIZE_BYTES) {
							const sizeMB = (dataBuffer.length / (1024 * 1024)).toFixed(2);
							throw new NodeOperationError(
								this.getNode(),
								`File size (${sizeMB}MB) exceeds the ${BINARY_UPLOAD_MAX_SIZE_MB} MB limit. Choose Presigned Upload (Local Files) or provide a public URL.`,
								{ itemIndex: i },
							);
						}

						const base64 = dataBuffer.toString('base64');
						const mimeType = binaryData.mimeType || 'application/octet-stream';
						const dataUri = `data:${mimeType};base64,${base64}`;

						options.body = { url: dataUri };
					} else {
						// Handle URL upload
						options.body = { url: this.getNodeParameter('mediaUrl', i) as string };
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Operation "${operation}" is not supported for resource "media".`,
						{ itemIndex: i },
					);
				}
			} else if (resource === 'post') {
				options.json = true;

				if (operation === 'get') {
					const postSubmissionId = this.getNodeParameter('postSubmissionId', i) as string;

					if (!postSubmissionId) {
						throw new NodeOperationError(
							this.getNode(),
							'Post Submission ID is required',
							{ itemIndex: i },
						);
					}

					options.method = 'GET';
					options.url = `${API_ENDPOINTS.POST_GET}/${postSubmissionId}`;
				} else if (operation === 'create') {
				options.method = 'POST';
				options.url = '/v2/posts';

				const platform = this.getNodeParameter('platform', i) as string;
				const accountId = (this.getNodeParameter('accountId', i) as { value: string }).value;

				// common options
				options.body = {
					post: {
						target: {
							targetType: platform,
						},
						content: {
							platform: platform,
							text: this.getNodeParameter('postContentText', i, '') as string,
							mediaUrls: (() => {
								const mediaUrlsParam = this.getNodeParameter('postContentMediaUrls', i);
								// Handle both string (comma-separated) and array inputs
								if (Array.isArray(mediaUrlsParam)) {
									if (platform === 'telegram') return mediaUrlsParam;
									// If already an array (e.g., from GET VIDEO imageUrls), use it directly
									return mediaUrlsParam.filter(url => url && typeof url === 'string');
								} else if (typeof mediaUrlsParam === 'string') {
									return splitMediaUrls(mediaUrlsParam, platform);
								}
								// If empty or other type, return empty array
								return [];
							})(),
						},
						accountId: accountId,
					},
				};

				// Validate media requirements for specific platforms
				const mediaUrls = options.body.post.content.mediaUrls;
				const requiresMedia = ['instagram', 'tiktok', 'pinterest', 'youtube'].includes(platform);

				if (requiresMedia && mediaUrls.length === 0) {
					throw new NodeOperationError(
						this.getNode(),
						`${platform.charAt(0).toUpperCase() + platform.slice(1)} requires you to post an image or video.`,
						{ itemIndex: i },
					);
				}

				// Handle options collection
				const postOptions = this.getNodeParameter('options', i, {}) as GoogleBusinessOptions & TelegramOptions & {
					scheduledTime?: string;
					linkedinPageId?: string | { value?: string };
					facebookMediaType?: string;
					facebookLink?: string;
					instagramMediaType?: string;
					instagramTrialReel?: string;
					instagramAudioName?: string;
					instagramCollaborators?: string;
					instagramAltText?: string;
					instagramCoverImageUrl?: string;
					pinterestAltText?: string;
					pinterestLink?: string;
					threadsReplyControl?: string;
					youtubeThumbnailUrl?: string;
					youtubePlaylistIds?: string[];
					imageCoverIndex?: number;
					videoCoverTimestamp?: number;
				};


				if (postOptions.scheduledTime) {
					// Ensure scheduledTime has timezone - append 'Z' for UTC if no timezone specified
					let scheduledTime = postOptions.scheduledTime;
					const hasTimezone =
						scheduledTime.includes('Z') ||
						scheduledTime.includes('+') ||
						scheduledTime.match(/[+-]\d{2}:\d{2}$/);

					if (!hasTimezone) {
						scheduledTime += 'Z'; // Assume UTC if no timezone specified
					}
					// Place scheduledTime at root level, not inside post object
					options.body.scheduledTime = scheduledTime;
				}

				// Preserve both settings for existing workflows. Blotato validates the slot even with a time.
				const useNextFreeSlot = this.getNodeParameter('useNextFreeSlot', i, false) as boolean;
				options.body.useNextFreeSlot = useNextFreeSlot;

				// thread handling for platforms that support threads
				if (THREAD_SUPPORTED_PLATFORMS.includes(platform)) {
					const threadInputMethod = this.getNodeParameter(
						'threadInputMethod',
						i,
						'manual',
					) as string;

					if (threadInputMethod === 'manual') {
						// Manual input method - use fixedCollection
						const additionalPostsData = this.getNodeParameter('postContentAdditionalPosts', i, {
							posts: [],
						}) as {
							posts: Array<{ text: string; mediaUrls: string }>;
						};

						if (additionalPostsData.posts && additionalPostsData.posts.length > 0) {
							options.body.post.content.additionalPosts = additionalPostsData.posts.map((post) => ({
								text: MEDIA_ONLY_THREADS.includes(platform) ? post.text ?? '' : post.text,
								mediaUrls: post.mediaUrls ? splitMediaUrls(post.mediaUrls, platform) : [],
							}));
						}
					} else if (threadInputMethod === 'array') {
						// Array input method - use dynamic data
						let threadPostsArray = this.getNodeParameter('threadPostsArray', i) as any;

						// Handle both string (from Fixed mode) and array (from Expression mode) inputs
						if (typeof threadPostsArray === 'string' && threadPostsArray.trim() !== '') {
							try {
								threadPostsArray = JSON.parse(threadPostsArray);
							} catch (error) {
								throw new NodeOperationError(
									this.getNode(),
									'Thread Posts must be a valid JSON array. Example: [{"text": "Post 1", "mediaUrls": []}, {"text": "Post 2", "mediaUrls": ["https://database.blotato.io/image.jpg"]}]',
									{ itemIndex: i },
								);
							}
						}

						if (
							MEDIA_ONLY_THREADS.includes(platform) &&
							(!Array.isArray(threadPostsArray) ||
								threadPostsArray.some(
									(post) =>
										!post || typeof post !== 'object' || Array.isArray(post) ||
										(post.text != null && typeof post.text !== 'string') ||
										(post.mediaUrls != null && typeof post.mediaUrls !== 'string' && !Array.isArray(post.mediaUrls)),
								))
						) {
							throw new NodeOperationError(
								this.getNode(),
								`Provide an array of ${platform === 'telegram' ? 'Telegram' : 'Discord'} thread posts with text or media URLs.`,
								{ itemIndex: i },
							);
						}
						if (Array.isArray(threadPostsArray) && threadPostsArray.length > 0) {
							options.body.post.content.additionalPosts = threadPostsArray.map((post: any) => ({
								text: post.text || '',
								mediaUrls: post.mediaUrls
									? Array.isArray(post.mediaUrls)
										? post.mediaUrls
										: typeof post.mediaUrls === 'string'
											? splitMediaUrls(post.mediaUrls, platform)
											: []
									: [],
							}));
						}
					}
				}

				// platform specific
				switch (platform) {
					case 'telegram':
						options.body.post.target = telegramTarget.call(
							this, i, options.body.post.content, postOptions,
						);
						break;
					case 'googlebusiness':
						options.body.post.target = googleBusinessTarget.call(
							this, i, options.body.post.content, postOptions,
						);
						break;
					case 'discord':
						options.body.post.target = await discordTarget.call(
							this,
							i,
							accountId,
							options.body.post.content,
							discordForums,
						);
						break;
					case 'slack': {
						const channel = this.getNodeParameter('slackChannelId', i, '') as { value: string } | string;
						const channelId = typeof channel === 'string' ? channel : channel?.value;
						if (typeof channelId !== 'string' || !SLACK_CHANNEL_ID.test(channelId.trim())) {
							throw new NodeOperationError(
								this.getNode(),
								'Choose a connected Slack channel or enter its ID, such as C0123456789.',
								{ itemIndex: i },
							);
						}
						if (!options.body.post.content.text.trim() && !mediaUrls.length) {
							throw new NodeOperationError(
								this.getNode(),
								'Add text or at least one image to the Slack post.',
								{ itemIndex: i },
							);
						}
						for (const url of mediaUrls) {
							if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
								throw new NodeOperationError(
									this.getNode(),
									'Use an HTTP or HTTPS image URL for the Slack post.',
									{ itemIndex: i },
								);
							}
							if (/\.(mp4|mov|webm|m4v|avi|mkv|mpeg|mpg)$/i.test(new URL(url).pathname)) {
								throw new NodeOperationError(
									this.getNode(),
									'Slack posts support text and images only. Remove the video or use an image.',
									{ itemIndex: i },
								);
							}
						}
						options.body.post.target.channelId = channelId.trim();
						break;
					}
					case 'facebook':
						options.body.post.target.pageId = (
							this.getNodeParameter('facebookPageId', i) as { value: string }
						).value;
						if (postOptions.facebookMediaType === 'story') {
							const url = mediaUrls[0]?.trim();
							if (mediaUrls.length !== 1 || !/^https?:\/\//i.test(url) || !URL.canParse(url)) {
								throw new NodeOperationError(
									this.getNode(),
									'A Facebook Story requires exactly one image or video URL (HTTP or HTTPS).',
									{ itemIndex: i },
								);
							}
							mediaUrls[0] = url;
						}
						if (postOptions.facebookMediaType) {
							options.body.post.target.mediaType = postOptions.facebookMediaType;
						}
						// Add link preview if specified
						if (postOptions.facebookLink) {
							options.body.post.target.link = postOptions.facebookLink;
						}
						break;
					case 'tiktok':
						const isDraft = this.getNodeParameter(
							'postCreateTiktokOptionIsDraft',
							i,
							false,
						) as boolean;

						// Get optional title for slideshows
						const tiktokTitle = this.getNodeParameter(
							'postCreateTiktokOptionTitle',
							i,
							'',
						) as string;

						options.body.post.target = {
							...options.body.post.target,
							privacyLevel: this.getNodeParameter(
								'postCreateTiktokOptionPrivacyLevel',
								i,
							) as string,
							disabledComments: this.getNodeParameter(
								'postCreateTiktokOptionDisabledComments',
								i,
								false,
							) as boolean,
							disabledDuet: this.getNodeParameter(
								'postCreateTiktokOptionDisabledDuet',
								i,
								false,
							) as boolean,
							disabledStitch: this.getNodeParameter(
								'postCreateTiktokOptionDisabledStitch',
								i,
								false,
							) as boolean,
							isBrandedContent: this.getNodeParameter(
								'postCreateTiktokOptionIsBrandedContent',
								i,
								false,
							) as boolean,
							isYourBrand: this.getNodeParameter(
								'postCreateTiktokOptionIsYourBrand',
								i,
								false,
							) as boolean,
							isAiGenerated: this.getNodeParameter(
								'postCreateTiktokOptionIsAiGenerated',
								i,
								false,
							) as boolean,
							autoAddMusic: this.getNodeParameter(
								'postCreateTiktokOptionAutoAddMusic',
								i,
								false,
							) as boolean,
							isDraft: isDraft,
							// Optional title for slideshows (visible even in draft mode)
							...(tiktokTitle ? { title: tiktokTitle } : {}),
							// Cover settings should not be sent when posting as draft
							imageCoverIndex: isDraft ? undefined : postOptions.imageCoverIndex,
							videoCoverTimestamp: isDraft ? undefined : postOptions.videoCoverTimestamp,
						};
						break;
					case 'bluesky':
						// Bluesky requires no additional configuration
						break;
					case 'threads':
						// Add reply control option from options if specified
						if (postOptions.threadsReplyControl) {
							options.body.post.target.replyControl = postOptions.threadsReplyControl;
						}
						break;
					case 'linkedin':
						// Add optional LinkedIn page ID from options
						if (postOptions.linkedinPageId) {
							const pageIdValue =
								typeof postOptions.linkedinPageId === 'object'
									? postOptions.linkedinPageId.value
									: postOptions.linkedinPageId;
							if (pageIdValue) {
								options.body.post.target.pageId = pageIdValue;
							}
						}
						break;
					case 'instagram': {
						const strategy = postOptions.instagramTrialReel;
						if (strategy !== undefined && strategy !== 'off') {
							if (strategy !== 'MANUAL' && strategy !== 'SS_PERFORMANCE') {
								throw new NodeOperationError(
									this.getNode(),
									'Choose Off, Manual or Automatic for Trial Reel.',
									{ itemIndex: i },
								);
							}
							if (postOptions.instagramMediaType === 'story') {
								throw new NodeOperationError(
									this.getNode(),
									'Choose Reel instead of Story or turn off Trial Reel.',
									{ itemIndex: i },
								);
							}
							// Leave URLs without a recognizable file extension to Blotato.
							const path = mediaUrls[0].trim().split(/[?#]/, 1)[0];
							const isImage = /\.(avif|bmp|gif|heic|heif|jpe?g|png|svg|tiff?|webp)$/i.test(path);
							if (mediaUrls.length !== 1 || !path || isImage) {
								throw new NodeOperationError(
									this.getNode(),
									'An Instagram Trial Reel requires exactly one video.',
									{ itemIndex: i },
								);
							}
							options.body.post.target.mediaType = 'reel';
							options.body.post.target.trial = { graduationStrategy: strategy };
						} else if (postOptions.instagramMediaType) {
							options.body.post.target.mediaType = postOptions.instagramMediaType;
						}
						// Add audio name for Reels
						if (postOptions.instagramAudioName) {
							options.body.post.target.audioName = postOptions.instagramAudioName;
						}
						// Add collaborators
						if (postOptions.instagramCollaborators) {
							// Split comma-separated usernames and trim whitespace
							const collaborators = postOptions.instagramCollaborators
								.split(',')
								.map((username) => username.trim())
								.filter(Boolean)
								.slice(0, 3); // Ensure max 3 collaborators
							if (collaborators.length > 0) {
								options.body.post.target.collaborators = collaborators;
							}
						}
						// Add alt text for accessibility
						if (postOptions.instagramAltText) {
							options.body.post.target.altText = postOptions.instagramAltText;
						}
						// Add cover image URL for Reels
						if (postOptions.instagramCoverImageUrl) {
							options.body.post.target.coverImageUrl = postOptions.instagramCoverImageUrl;
						}
						break;
					}
					case 'pinterest':
						const boardId = locatorId(this.getNodeParameter('pinterestBoardId', i));
						if (!/^\d+$/.test(boardId)) {
							throw new NodeOperationError(
								this.getNode(),
								'Select a Pinterest board or enter its ID as a string of digits.',
								{ itemIndex: i },
							);
						}
						options.body.post.target.boardId = boardId;
						// Optional fields
						const pinTitle = this.getNodeParameter(
							'postCreatePinterestOptionTitle',
							i,
							'',
						) as string;
						if (pinTitle) {
							options.body.post.target.title = pinTitle;
						}
						// Get alt text and link from options
						if (postOptions.pinterestAltText) {
							options.body.post.target.altText = postOptions.pinterestAltText;
						}
						if (postOptions.pinterestLink) {
							options.body.post.target.link = postOptions.pinterestLink;
						}
						break;
					case 'youtube': {
						// YouTube requires several fields
						options.body.post.target.title = this.getNodeParameter(
							'postCreateYoutubeOptionTitle',
							i,
						) as string;
						options.body.post.target.privacyStatus = this.getNodeParameter(
							'postCreateYoutubeOptionPrivacyStatus',
							i,
						) as string;
						options.body.post.target.shouldNotifySubscribers = this.getNodeParameter(
							'postCreateYoutubeOptionShouldNotifySubscribers',
							i,
						) as boolean;
						options.body.post.target.isMadeForKids = this.getNodeParameter(
							'postCreateYoutubeOptionMadeForKids',
							i,
						) as boolean;
						options.body.post.target.containsSyntheticMedia = this.getNodeParameter(
							'postCreateYoutubeOptionContainsSyntheticMedia',
							i,
						) as boolean;
						const { youtubeThumbnailUrl, youtubePlaylistIds } = postOptions;
						if (youtubeThumbnailUrl != null) {
							const url = typeof youtubeThumbnailUrl === 'string' ? youtubeThumbnailUrl.trim() : null;
							if (url === null || (url && (!/^https?:\/\//i.test(url) || !URL.canParse(url)))) {
								throw new NodeOperationError(
									this.getNode(),
									'Enter a public HTTP or HTTPS image URL for the YouTube thumbnail',
									{ itemIndex: i },
								);
							}
							if (url) options.body.post.target.thumbnailUrl = url;
						}
						if (youtubePlaylistIds != null) {
							if (
								!Array.isArray(youtubePlaylistIds) ||
								youtubePlaylistIds.length > 5 ||
								youtubePlaylistIds.some((id) => typeof id !== 'string' || !id.trim())
							) {
								throw new NodeOperationError(
									this.getNode(),
									'Select up to five YouTube playlists or provide an array of up to five non-empty playlist IDs',
									{ itemIndex: i },
								);
							}
							if (youtubePlaylistIds.length) {
								options.body.post.target.playlistIds = youtubePlaylistIds.map((id) => id.trim());
							}
						}
						break;
					}
					case 'twitter':
						// Twitter requires no additional configuration
						// Only targetType is needed, which is already set above
						// Thread support is handled via additionalPosts
						break;
					default:
						throw new NodeOperationError(
							this.getNode(),
							`Platform "${platform}" is not supported for resource "post".`,
							{ itemIndex: i },
						);
				}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Operation "${operation}" is not supported for resource "post".`,
						{ itemIndex: i },
					);
				}
			} else {
				throw new NodeOperationError(this.getNode(), `Resource "${resource}" is not supported.`, { itemIndex: i });
			}


			const credentials = await this.getCredentials('blotatoApi');
			// prepend server to path
			options.url = credentials.server + options.url!;

			let response;
			try {
				response = await this.helpers.httpRequestWithAuthentication.call(
					this,
					'blotatoApi',
					options,
				);
			} catch (error) {
				if (this.continueOnFail()) {
					const errorMessage = error.message || 'An error occurred';
					const errorDescription = error.description || error.response?.data?.message || error.response?.data?.error || '';

					const combinedMessage = errorDescription && errorDescription !== errorMessage
						? `${errorMessage}: ${errorDescription}`
						: errorMessage;

					returnData.push({
						json: {
							error: combinedMessage,
							errorDetails: error,
						},
						pairedItem: { item: i },
						error: new NodeApiError(this.getNode(), error as JsonObject, {
							itemIndex: i,
						}),
					});
					continue;
				}

				throw new NodeApiError(this.getNode(), error as JsonObject, {
					itemIndex: i,
				});
			}

			// Handle different operations
			if (resource === 'video' && operation === 'get') {
				const responseData = typeof response === 'string' ? JSON.parse(response) : response;
				const status = responseData?.item?.status;

				if (status && ['generating-script', 'script-ready', 'queueing'].includes(status)) {
					// Add a hint message to the response
					const hintMessage = `⚠️ Your video/carousel is not done yet. Wait a little longer, and check you have sufficient credits if you are generating AI images or AI videos: ${BLOTATO_URLS.BILLING}`;

					// Add the hint as a property in the response
					if (responseData.item) {
						responseData.item._hint = hintMessage;
					}

					returnData.push({
						json: responseData,
						pairedItem: { item: i }
					});
				} else {
					returnData.push({ json: response, pairedItem: { item: i } });
				}
			} else if (resource === 'video' && operation === 'delete') {
				// DELETE returns 204 No Content, so we create a success message
				const videoId = this.getNodeParameter('videoId', i) as string;
				returnData.push({
					json: {
						success: true,
						message: `Video ID ${videoId} deleted successfully`
					},
					pairedItem: { item: i }
				});
			} else if (resource === 'source' && operation === 'get') {
				const responseData = typeof response === 'string' ? JSON.parse(response) : response;
				const status = responseData?.status;

				// Clean transcript if option is enabled and content exists
				const shouldCleanTranscript = this.getNodeParameter('cleanTranscript', i, true) as boolean;
				if (shouldCleanTranscript && responseData?.content) {
					responseData.content = cleanTranscript(responseData.content);
				}

				// Add helpful hints based on source resolution status
				if (status === 'pending' || status === 'processing') {
					if (!responseData._hint) {
						responseData._hint = '⏳ Source is still being processed. Try again in a moment.';
					}
				} else if (status === 'failed' && responseData.error) {
					if (!responseData._hint) {
						responseData._hint = `❌ Source extraction failed: ${responseData.error}`;
					}
				} else if (status === 'completed' || status === 'success') {
					if (!responseData._hint) {
						responseData._hint = '✅ Source content extracted successfully!';
					}
				}

				returnData.push({
					json: responseData,
					pairedItem: { item: i }
				});
			} else if (resource === 'source' && operation === 'create') {
				const responseData = typeof response === 'string' ? JSON.parse(response) : response;

				// Add hint about polling for results
				if (responseData.id && !responseData._hint) {
					responseData._hint = `📋 Source submitted for processing. Use "Get Source" with ID: ${responseData.id} to retrieve the extracted content.`;
				}

				returnData.push({
					json: responseData,
					pairedItem: { item: i }
				});
			} else if (resource === 'post' && operation === 'get') {
				const responseData = typeof response === 'string' ? JSON.parse(response) : response;
				const status = responseData?.status;

				// Add helpful hints based on post status
				if (status === 'in-progress') {
					if (!responseData._hint) {
						responseData._hint = '⏳ Your post is still being processed. Check again in a moment.';
					}
				} else if (status === 'failed' && responseData.errorMessage) {
					if (!responseData._hint) {
						responseData._hint = `❌ Post failed: ${responseData.errorMessage}`;
					}
				} else if (status === 'published' && responseData.publicUrl) {
					if (!responseData._hint) {
						responseData._hint = `✅ Post published successfully! View it at: ${responseData.publicUrl}`;
					}
				}

				returnData.push({
					json: responseData,
					pairedItem: { item: i }
				});
			} else {
				returnData.push({ json: response, pairedItem: { item: i } });
			}
		}

		return [returnData];
	}
}
