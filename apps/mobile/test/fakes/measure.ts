import { View } from 'react-native';

type Done = (x: number, y: number, width: number, height: number) => void;

const isDone = (value: unknown): value is Done => typeof value === 'function';

/** Jest has no native layout, so a menu that opens from a control is told where that control is. */
export function stubMeasureInWindow(frame: [number, number, number, number] = [16, 60, 200, 44]) {
  return jest.spyOn(View.prototype, 'measureInWindow').mockImplementation((...args: unknown[]) => {
    const [done] = args;
    if (isDone(done)) done(...frame);
  });
}
