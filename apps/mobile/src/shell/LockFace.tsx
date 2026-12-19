import {
  nativeEyesAvailable,
  VigilGuardianEyes,
  type EyesMood,
} from '../../modules/signer/guardianEyes';
import { guardianDimensions } from '../components/guardian';
import { GuardianMark } from '../components/GuardianMark';

export interface LockFaceProps {
  size: 'lg' | 'compact';
  mood: EyesMood;
  testID: string;
}

/**
 * The lock screen's eyes. The signer draws them, so that they can follow the password being
 * typed without the app's JavaScript ever seeing how long it is. Without the signer there is no
 * password field either, and the app's own guardian stands in so the page still reads.
 */
export function LockFace({ size, mood, testID }: LockFaceProps) {
  if (!nativeEyesAvailable())
    return <GuardianMark size={size} mood={mood} decorative testID={testID} />;
  const { width, height } = guardianDimensions(size);
  return <VigilGuardianEyes mood={mood} width={width} height={height} testID={testID} />;
}
