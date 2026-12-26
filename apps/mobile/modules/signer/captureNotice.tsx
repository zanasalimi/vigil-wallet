import { AppText } from '../../src/components/AppText';
import { captureCopy } from '../../src/copy/capture';

export function CaptureNotice(): React.JSX.Element {
  return (
    <AppText variant="footnote" color="secondary" accessibilityRole="alert">
      {captureCopy.fieldUnprotected}
    </AppText>
  );
}
