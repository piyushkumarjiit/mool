import { Image, type ImageSourcePropType, type ImageStyle, type StyleProp } from "react-native";
import backIcon from "../../assets/icons/back.png";
import bookIcon from "../../assets/icons/book.png";
import bookmarkFilledIcon from "../../assets/icons/bookmark-filled.png";
import bookmarkOutlineIcon from "../../assets/icons/bookmark.png";
import chevronRightIcon from "../../assets/icons/chevron-right.png";
import closeIcon from "../../assets/icons/close.png";
import copyIcon from "../../assets/icons/copy.png";
import editIcon from "../../assets/icons/edit.png";
import expandMoreIcon from "../../assets/icons/expand-more.png";
import historyIcon from "../../assets/icons/history.png";
import infoIcon from "../../assets/icons/info.png";
import refreshIcon from "../../assets/icons/refresh.png";
import searchIcon from "../../assets/icons/search.png";
import settingsIcon from "../../assets/icons/settings.png";
import shareIcon from "../../assets/icons/share.png";
import stopIcon from "../../assets/icons/stop.png";
import voiceOffIcon from "../../assets/icons/voice-off.png";
import volumeIcon from "../../assets/icons/volume.png";

export const ICON_SOURCES = {
  search: searchIcon,
  bookmark: bookmarkFilledIcon,
  "bookmark-outline": bookmarkOutlineIcon,
  settings: settingsIcon,
  volume: volumeIcon,
  "voice-off": voiceOffIcon,
  stop: stopIcon,
  copy: copyIcon,
  share: shareIcon,
  back: backIcon,
  close: closeIcon,
  "chevron-right": chevronRightIcon,
  "expand-more": expandMoreIcon,
  history: historyIcon,
  book: bookIcon,
  edit: editIcon,
  refresh: refreshIcon,
  info: infoIcon,
} as const satisfies Record<string, ImageSourcePropType>;

export type IconName = keyof typeof ICON_SOURCES;

export const ICON_NAMES = Object.keys(ICON_SOURCES) as readonly IconName[];

export interface IconProps {
  name: IconName;
  size?: number | undefined;
  color?: string | undefined;
  accessibilityLabel?: string | undefined;
  style?: StyleProp<ImageStyle>;
}

/**
 * Monochrome tinted Material icon backed by bundled 1x/2x/3x PNG assets.
 * Zero native vector-font or emoji dependencies.
 */
export function Icon({ name, size = 20, color, accessibilityLabel, style }: IconProps) {
  const imageStyle: StyleProp<ImageStyle> = [
    { width: size, height: size },
    color ? { tintColor: color } : undefined,
    style,
  ];
  if (accessibilityLabel) {
    return (
      <Image
        source={ICON_SOURCES[name]}
        style={imageStyle}
        resizeMode="contain"
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
      />
    );
  }
  return (
    <Image
      source={ICON_SOURCES[name]}
      style={imageStyle}
      resizeMode="contain"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
