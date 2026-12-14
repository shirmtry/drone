export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Quy Nhon AI Aerial Logistics Simulation API',
    version: '1.0.0',
    description:
      'Deterministic simulation-only API for a mother drone + child drone swarm over Quy Nhon, Gia Lai. Live flight control is disabled. Airspace is UNKNOWN / UNVERIFIED. All hubs are simulation candidates.',
  },
  servers: [{ url: 'http://localhost:8787', description: 'Local simulation backend' }],
  tags: [
    { name: 'Scenarios' },
    { name: 'Fleet' },
    { name: 'Orders' },
    { name: 'Missions' },
    { name: 'Recovery' },
    { name: 'Simulation' },
    { name: 'Analytics' },
    { name: 'Safety' },
  ],
  components: {
    securitySchemes: {
      simulationOnly: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Simulation-Mode',
        description: 'Optional header. Must be "true" if supplied; live flight is always rejected.',
      },
    },
    schemas: {
      ScenarioConfig: {
        type: 'object',
        required: ['seed'],
        properties: {
          seed: { type: 'integer', example: 20261207 },
          orderCount: { type: 'integer', minimum: 1, maximum: 5000, example: 500 },
          durationHours: { type: 'number', example: 12 },
          startTime: { type: 'string', format: 'date-time', example: '2026-12-07T08:00:00+07:00' },
          demandLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
          weatherProfile: { type: 'string', enum: ['NORMAL', 'WINDY', 'RAIN', 'HEATWAVE'] },
          fleetSize: { type: 'integer', maximum: 8 },
          motherCapacity: { type: 'integer', maximum: 8 },
          emergencyHubs: { type: 'integer', maximum: 4 },
          simulationSpeed: { type: 'number', maximum: 100 },
          reservePct: { type: 'number' },
          childPayloadKg: { type: 'number' },
          reserveChildCount: { type: 'integer', maximum: 8 },
        },
      },
      Error: {
        type: 'object',
        properties: { error: { type: 'string' }, details: { type: 'object' } },
      },
      IncidentRequest: {
        type: 'object',
        required: ['type'],
        properties: {
          type: {
            type: 'string',
            enum: ['COMM_LOSS', 'HUB_OUTAGE', 'WIND_GUST', 'PERSON_INTRUSION', 'BATTERY_DEGRADATION', 'URGENT_ORDER'],
          },
          targetId: { type: 'string', nullable: true },
          durationSec: { type: 'integer', default: 180 },
        },
      },
    },
  },
  paths: {
    '/api/scenarios': {
      get: {
        tags: ['Scenarios'],
        summary: 'List saved scenarios',
        responses: { '200': { description: 'Scenario list' } },
      },
      post: {
        tags: ['Scenarios'],
        summary: 'Generate a deterministic scenario',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ScenarioConfig' } } },
        },
        responses: {
          '201': { description: 'Scenario generated; same seed/config returns same checksum' },
          '400': { description: 'Invalid input' },
          '403': { description: 'Live flight mode rejected' },
        },
      },
    },
    '/api/scenarios/{id}': {
      get: {
        tags: ['Scenarios'],
        summary: 'Get scenario metadata',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Scenario summary' }, '404': { description: 'Not found' } },
      },
    },
    '/api/scenarios/{id}/generate-orders': {
      post: {
        tags: ['Scenarios'],
        summary: 'Return the deterministic synthetic order set',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Orders' } },
      },
    },
    '/api/scenarios/{id}/start': {
      post: {
        tags: ['Simulation'],
        summary: 'Start or resume simulation',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/pause': {
      post: {
        tags: ['Simulation'],
        summary: 'Pause simulation',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/stop': {
      post: {
        tags: ['Simulation'],
        summary: 'Stop simulation',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/reset': {
      post: {
        tags: ['Simulation'],
        summary: 'Reset scenario to deterministic initial state',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/step': {
      post: {
        tags: ['Simulation'],
        summary: 'Advance simulation by a fixed number of seconds while paused',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: { 'application/json': { schema: { type: 'object', properties: { seconds: { type: 'integer', default: 60 } } } } },
        },
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/speed': {
      post: {
        tags: ['Simulation'],
        summary: 'Set simulation speed (1x..100x)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['speed'], properties: { speed: { type: 'number', enum: [1, 2, 5, 10, 25, 100] } } } } },
        },
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/state': {
      get: {
        tags: ['Simulation'],
        summary: 'Authoritative simulation state',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Simulation state' } },
      },
    },
    '/api/scenarios/{id}/save': {
      post: {
        tags: ['Scenarios'],
        summary: 'Persist a state snapshot',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Snapshot saved' } },
      },
    },
    '/api/scenarios/{id}/load': {
      post: {
        tags: ['Scenarios'],
        summary: 'Restore the latest state snapshot',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'State restored' }, '404': { description: 'No snapshot' } },
      },
    },
    '/api/scenarios/{id}/replay': {
      get: {
        tags: ['Scenarios'],
        summary: 'Get recorded replay frames',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Replay frames' } },
      },
    },
    '/api/scenarios/compare': {
      post: {
        tags: ['Scenarios'],
        summary: 'Compare two seeds deterministically',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['seedA', 'seedB'],
                properties: { seedA: { type: 'integer' }, seedB: { type: 'integer' }, orderCount: { type: 'integer' } },
              },
            },
          },
        },
        responses: { '200': { description: 'Comparison' } },
      },
    },
    '/api/fleet': {
      get: {
        tags: ['Fleet'],
        summary: 'Mother drone, all child drones and fleet summary',
        responses: { '200': { description: 'Fleet' } },
      },
    },
    '/api/fleet/mother': {
      get: { tags: ['Fleet'], summary: 'Mother drone state', responses: { '200': { description: 'Mother drone' } } },
    },
    '/api/fleet/children': {
      get: { tags: ['Fleet'], summary: 'Child drone states', responses: { '200': { description: 'Child drones' } } },
    },
    '/api/fleet/{droneId}': {
      get: {
        tags: ['Fleet'],
        summary: 'One vehicle by ID',
        parameters: [{ name: 'droneId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Vehicle' }, '404': { description: 'Not found' } },
      },
    },
    '/api/orders': {
      get: {
        tags: ['Orders'],
        summary: 'Filter, sort and page synthetic orders',
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'priority', in: 'query', schema: { type: 'string' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sort', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer' } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer' } },
        ],
        responses: { '200': { description: 'Orders page' } },
      },
    },
    '/api/orders/{orderId}': {
      get: {
        tags: ['Orders'],
        summary: 'Order details and lifecycle history',
        parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order' }, '404': { description: 'Not found' } },
      },
    },
    '/api/missions': {
      get: { tags: ['Missions'], summary: 'Mission list and decision rationale', responses: { '200': { description: 'Missions' } } },
    },
    '/api/recovery-hubs': {
      get: { tags: ['Recovery'], summary: 'Recovery hubs with verification status', responses: { '200': { description: 'Hubs' } } },
    },
    '/api/telemetry': {
      get: {
        tags: ['Fleet'],
        summary: 'Recorded telemetry samples',
        parameters: [{ name: 'droneId', in: 'query', schema: { type: 'string' } }],
        responses: { '200': { description: 'Telemetry' } },
      },
    },
    '/api/analytics': {
      get: { tags: ['Analytics'], summary: 'Operational analytics', responses: { '200': { description: 'Analytics' } } },
    },
    '/api/events': {
      get: { tags: ['Simulation'], summary: 'Simulation event log', responses: { '200': { description: 'Events' } } },
    },
    '/api/sim/incidents': {
      post: {
        tags: ['Simulation'],
        summary: 'Inject a simulated incident',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/IncidentRequest' } } } },
        responses: { '200': { description: 'Incident applied' } },
      },
    },
    '/api/parachute/simulate': {
      post: {
        tags: ['Simulation'],
        summary: 'Experimental parachute envelope analysis (hardware disabled)',
        responses: { '200': { description: 'Parachute analysis' } },
      },
    },
    '/api/health': {
      get: { tags: ['Safety'], summary: 'Health and safety gate status', responses: { '200': { description: 'Health' } } },
    },
    '/api/safety': {
      get: { tags: ['Safety'], summary: 'Flight-readiness gate', responses: { '200': { description: 'Safety gate' } } },
    },
    '/api/openapi.json': {
      get: { tags: ['Safety'], summary: 'OpenAPI document', responses: { '200': { description: 'OpenAPI' } } },
    },
  },
};
