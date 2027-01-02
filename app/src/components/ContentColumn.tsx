import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

export const CONTENT_COLUMN_MAX_WIDTH = 640;

export interface ContentColumnProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Centered reading column capping width on Android tablets while staying full-width on phones.
 */
export function ContentColumn({ children, style }: ContentColumnProps) {
  return <View style={[styles.column, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  column: {
    width: "100%",
    maxWidth: CONTENT_COLUMN_MAX_WIDTH,
    alignSelf: "center",
  },
});
