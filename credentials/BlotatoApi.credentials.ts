import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class BlotatoApi implements ICredentialType {
	name = 'blotatoApi';

	displayName = 'Blotato API';

	icon = 'file:../nodes/Blotato/blotato.svg' as const;

	documentationUrl = 'https://help.blotato.com/api/start#authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description: 'Your Blotato API key',
		},
		{
			displayName: 'Blotato Server',
			name: 'server',
			type: 'string',
			default: 'https://backend.blotato.com',
			description: 'The server to connect to. Just leave it as a default',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'blotato-api-key': '={{$credentials?.apiKey}}',
				'x-blotato-client': 'n8n',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials?.server}}',
			url: '/v2/users/me',
			method: 'GET',
		},
	};
}
