const getPriorityMock = jest.fn();
const setPriorityMock = jest.fn();
const warnMock = jest.fn();
let isWindows = true;

jest.mock('electron', () => ({ app: {} }));
jest.mock('os', () => ({
  ...jest.requireActual('os'),
  getPriority: getPriorityMock,
  setPriority: setPriorityMock,
}));
jest.mock('../platform', () => ({
  get IS_WINDOWS() {
    return isWindows;
  },
  IS_LINUX: false,
}));
jest.mock('../logger', () => ({ info: jest.fn(), error: jest.fn(), warn: warnMock }));

describe('startup process priority', () => {
  beforeEach(() => {
    jest.resetModules();
    isWindows = true;
    getPriorityMock.mockReset();
    setPriorityMock.mockReset();
    warnMock.mockReset();
  });

  it.each([10, 19])(
    'normalizes inherited background priority %i before app initialization',
    async (priority) => {
      getPriorityMock.mockReturnValue(priority);
      const { configureProcessPriority } = await import('../autoLaunch');

      configureProcessPriority();

      expect(setPriorityMock).toHaveBeenCalledWith(0);
    },
  );

  it.each([0, -7])('preserves an existing normal or higher priority %i', async (priority) => {
    getPriorityMock.mockReturnValue(priority);
    const { configureProcessPriority } = await import('../autoLaunch');

    configureProcessPriority();

    expect(setPriorityMock).not.toHaveBeenCalled();
  });

  it('leaves process scheduling on other platforms unchanged', async () => {
    isWindows = false;
    const { configureProcessPriority } = await import('../autoLaunch');

    configureProcessPriority();

    expect(getPriorityMock).not.toHaveBeenCalled();
    expect(setPriorityMock).not.toHaveBeenCalled();
  });

  it('continues startup if the inherited priority cannot be read', async () => {
    getPriorityMock.mockImplementation(() => {
      throw new Error('Priority unavailable');
    });
    const { configureProcessPriority } = await import('../autoLaunch');

    expect(() => configureProcessPriority()).not.toThrow();
    expect(setPriorityMock).not.toHaveBeenCalled();
    expect(warnMock).toHaveBeenCalled();
  });

  it('continues startup if Windows rejects a priority change', async () => {
    getPriorityMock.mockReturnValue(10);
    setPriorityMock.mockImplementation(() => {
      throw new Error('Access denied');
    });
    const { configureProcessPriority } = await import('../autoLaunch');

    expect(() => configureProcessPriority()).not.toThrow();
    expect(warnMock).toHaveBeenCalled();
  });
});
