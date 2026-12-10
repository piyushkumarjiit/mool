import type { Entry } from "@mool/schema";
import { useRouter } from "expo-router";
import { useRef } from "react";
import { Pressable, SectionList, StyleSheet, Text, View, useColorScheme } from "react-native";
import { buildAllWordsSections, type WordSection } from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { getTheme, resolveThemeMode } from "../theme/tokens";

/** All words, A–Z screen with alphabetical section index from the offline snapshot. */
export default function AllWordsScreen() {
  const router = useRouter();
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  const c = theme.colors;
  const sections = buildAllWordsSections(useSnapshot().entries);
  const total = sections.reduce((sum, sec) => sum + sec.data.length, 0);
  const listRef = useRef<SectionList<Entry, WordSection>>(null);
  const pendingJump = useRef<number | null>(null);
  const jumpTo = (sectionIndex: number) => {
    pendingJump.current = sectionIndex;
    listRef.current?.scrollToLocation({ sectionIndex, itemIndex: 0, animated: false });
  };
  const hiStyle = {
    color: c.hindi,
    fontFamily: theme.fonts.semiBold,
    fontSize: 17,
    lineHeight: theme.devanagariLineHeight(17),
  };

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <View style={[s.appbar, { borderBottomColor: c.hairline }]}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ padding: 6 }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: "600" }}>←</Text>
        </Pressable>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 18, fontWeight: "700" }}>
          All words, A–Z
        </Text>
      </View>
      <Text
        style={{
          color: c.text2,
          fontSize: 13,
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 4,
        }}
      >
        {total} words, A–Z.
      </Text>
      <View style={[s.f1, { flexDirection: "row" }]}>
        <SectionList
          ref={listRef}
          sections={sections}
          keyExtractor={(item) => item.entry_id}
          contentContainerStyle={{ paddingBottom: 24 }}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            const sectionIndex = pendingJump.current;
            pendingJump.current = null;
            listRef.current
              ?.getScrollResponder()
              ?.scrollTo({ y: index * averageItemLength, animated: false });
            if (sectionIndex === null) return;
            setTimeout(
              () =>
                listRef.current?.scrollToLocation({ sectionIndex, itemIndex: 0, animated: false }),
              50,
            );
          }}
          renderSectionHeader={({ section }) => (
            <Text
              style={{
                backgroundColor: c.bg,
                color: c.text2,
                fontSize: 13,
                fontWeight: "700",
                paddingHorizontal: 16,
                paddingVertical: 6,
              }}
            >
              {section.title}
            </Text>
          )}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push({ pathname: "/word/[id]", params: { id: item.entry_id } })}
              style={[s.row, { backgroundColor: c.surface, borderBottomColor: c.hairline }]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1 }}>
                {item.headword}
              </Text>
              <Text accessibilityLanguage="hi-IN" style={hiStyle}>
                {item.published_revision.payload.senses[0]?.formal_hindi.devanagari ?? ""}
              </Text>
            </Pressable>
          )}
        />
        <View accessibilityLabel="Section index" style={s.indexBar}>
          {sections.map((sec, sectionIndex) => (
            <Pressable
              key={sec.title}
              accessibilityLabel={`Jump to ${sec.title}`}
              onPress={() => jumpTo(sectionIndex)}
              style={{ paddingHorizontal: 4, paddingVertical: 2 }}
            >
              <Text style={{ color: c.primary, fontSize: 11, fontWeight: "700" }}>{sec.title}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  appbar: { flexDirection: "row", alignItems: "center", padding: 12, borderBottomWidth: 1, gap: 8 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    minHeight: 48,
    borderBottomWidth: 1,
    gap: 12,
  },
  indexBar: { justifyContent: "center", alignItems: "center", paddingHorizontal: 6, gap: 2 },
});
