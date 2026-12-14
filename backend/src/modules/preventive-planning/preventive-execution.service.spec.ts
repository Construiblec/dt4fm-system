import { withLockRetry } from './preventive-execution.service';

const lockError = () =>
  Object.assign(new Error('bloqueado'), {
    response: {
      data: { messages: [{ message: 'this lock was not aquired' }] },
    },
  });

describe('withLockRetry', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('repite dos veces si openMAINT tiene el preventivo bloqueado', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(lockError())
      .mockRejectedValueOnce(lockError())
      .mockResolvedValue('hecho');

    const result = withLockRetry(call);
    await jest.advanceTimersByTimeAsync(2000);

    await expect(result).resolves.toBe('hecho');
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('no repite otros errores ni pasa de dos reintentos', async () => {
    const other = jest.fn().mockRejectedValue(new Error('500'));
    await expect(withLockRetry(other)).rejects.toThrow('500');
    expect(other).toHaveBeenCalledTimes(1);

    const locked = jest.fn().mockRejectedValue(lockError());
    const result = withLockRetry(locked);
    const failed = expect(result).rejects.toThrow('bloqueado');
    await jest.advanceTimersByTimeAsync(2000);
    await failed;
    expect(locked).toHaveBeenCalledTimes(3);
  });
});
