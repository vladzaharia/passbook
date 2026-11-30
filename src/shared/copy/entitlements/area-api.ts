export const LABEL_API = {
  api: 'API access',
  'api.rateTier': 'API rate per key',
  'api.orgRate': 'API rate per organization',
  'api.keys': 'API keys',
  'api.ipAllow': 'Key IP allow list',
  webhooks: 'Webhooks',
  'webhooks.endpoints': 'Webhook endpoints',
} as const;

export const LEVEL_LABEL_API = {
  api: { off: 'Off', read: 'Read only', full: 'Full' },
  'api.rateTier': {
    t60: '60 a minute',
    t120: '120 a minute',
    t600: '600 a minute',
    t3000: '3,000 a minute',
    t6000: '6,000 a minute',
    t12000: '12,000 a minute',
  },
  'api.orgRate': {
    t120: '120 a minute',
    t240: '240 a minute',
    t1200: '1,200 a minute',
    t6000: '6,000 a minute',
    t12000: '12,000 a minute',
  },
} as const;
