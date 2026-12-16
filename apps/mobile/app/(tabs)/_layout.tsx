import { SheetBehind } from '../../src/components/SheetBehind';
import { AppTabs } from '../../src/shell/AppTabs';

// Android and every platform without native tabs use the Material navigation bar.
export default function TabsLayout() {
  return (
    <SheetBehind>
      <AppTabs />
    </SheetBehind>
  );
}
