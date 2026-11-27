// Pages never imports the HTTP transport, even when ?mock=0 is supplied.
import { createRecordedApi } from './recorded-api.js';
export const createApi = (_mock, options) => createRecordedApi(options);
export { mapCustomers, incidentEvidence } from './customer-data.js';
