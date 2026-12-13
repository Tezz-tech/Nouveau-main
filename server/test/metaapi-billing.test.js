import { describe, it, expect } from 'vitest';
import { mapSdkError } from '../src/integrations/metaapi/live.js';
import { userFacing } from '../src/integrations/metaapi/errors.js';

describe('MetaApi plan or credit problems', () => {
  it('tell the user MetaApi is down', () => {
    for (const err of [
      { name: 'ForbiddenError', status: 403, message: 'Forbidden' },
      { name: 'ValidationError', status: 400, message: 'Please top up your account' },
      { message: 'Your subscription has expired' },
    ]) {
      expect(mapSdkError(err).code).toBe('service_down');
    }
    expect(userFacing('service_down').message).toBe('MetaApi is currently down.');
  });

  it('leave broker problems as they were', () => {
    expect(mapSdkError({ message: 'E_AUTH' }).code).toBe('invalid_credentials');
    expect(mapSdkError({ status: 429, message: 'slow down' }).code).toBe('rate_limited');
  });
});
