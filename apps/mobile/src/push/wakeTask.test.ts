const mockDefineTask = jest.fn();
const mockRegisterTaskAsync = jest.fn(() => Promise.resolve(null));

jest.mock('./loadWakeSources', () => ({ loadWakeSources: jest.fn() }));
jest.mock('expo-task-manager', () => ({ defineTask: mockDefineTask }));
jest.mock('expo-notifications', () => ({
  registerTaskAsync: mockRegisterTaskAsync,
  BackgroundNotificationTaskResult: { NewData: 0, NoData: 1, Failed: 2 },
}));

describe('wake task module', () => {
  it('defines and registers the task when it is first required', () => {
    jest.isolateModules(() => {
      jest.requireActual('./wakeTask');
    });
    expect(mockDefineTask).toHaveBeenCalledWith('vigil-wake', expect.any(Function));
    expect(mockRegisterTaskAsync).toHaveBeenCalledWith('vigil-wake');
  });
});
