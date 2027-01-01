import { Linking, Platform } from "react-native";

const ANDROID_TTS_SETTINGS_INTENT = "com.android.settings.TTS_SETTINGS";

/**
 * Open the operating system text-to-speech settings screen so readers can
 * install or enable a Hindi voice. On Android, tries the TTS settings intent
 * and falls back to general app settings; on iOS and other platforms, opens
 * app settings directly.
 */
export async function openVoiceSettings(): Promise<void> {
  if (Platform.OS === "android") {
    try {
      await Linking.sendIntent(ANDROID_TTS_SETTINGS_INTENT);
    } catch {
      await Linking.openSettings().catch(() => {});
    }
    return;
  }
  await Linking.openSettings().catch(() => {});
}
