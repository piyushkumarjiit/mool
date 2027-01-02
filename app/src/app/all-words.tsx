import type { Entry } from "@mool/schema";
import { useRouter } from "expo-router";
import { useRef } from "react";
import { Pressable, ScrollView, SectionList, StyleSheet, Text, View } from "react-native";
import { ContentColumn } from "../components/ContentColumn";
import { Icon } from "../components/Icon";
import { buildAllWordsSections, type WordSection } from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES, MAX_FONT_SCALE } from "../theme/tokens";

/** All words, A–Z screen with alphabetical section index from the offline snapshot. */
export default function AllWordsScreen() {
  const router = useRouter();
  const { theme, hindiScale = 1 } = usePreferences();
  const c = theme.colors;
  const sections = buildAllWordsSections(useSnapshot().entries);
  const total = sections.reduce((sum, sec) => sum + sec.data.length, 0);
  const listRef = useRef<SectionList<Entry, WordSection>>(null);
  const pendingJump = useRef<number | null>(null);
  const jumpTo = (sectionIndex: number) => {
    pendingJump.current = sectionIndex;
    listRef.current?.scrollToLocation({ sectionIndex, itemIndex: 0, animated: false });
  };
  const hiSize = Math.round(17 * hindiScale);
  const hiStyle = {
    color: c.hindi,
    fontFamily: (theme.fonts ?? FONT_FAMILIES).semiBold,
    fontSize: hiSize,
    lineHeight: theme.devanagariLineHeight(hiSize),
    includeFontPadding: true,
  };

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <ContentColumn style={s.f1}>
        <View style={[s.appbar, { borderBottomColor: c.hairline }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            style={s.backBtn}
          >
            <Icon name="back" size={20} color={c.text} />
          </Pressable>
          <Text
            accessibilityRole="header"
            style={{ color: c.text, fontSize: 18, fontWeight: "700" }}
          >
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
                  listRef.current?.scrollToLocation({
                    sectionIndex,
                    itemIndex: 0,
                    animated: false,
                  }),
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
            renderItem={({ item }) => {
              const hindi =
                item.published_revision.payload.senses[0]?.formal_hindi.devanagari ?? "";
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={hindi ? `${item.headword}, ${hindi}` : item.headword}
                  onPress={() =>
                    router.push({ pathname: "/word/[id]", params: { id: item.entry_id } })
                  }
                  style={[s.row, { backgroundColor: c.surface, borderBottomColor: c.hairline }]}
                >
                  <Text
                    style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1, minWidth: 0 }}
                  >
                    {item.headword}
                  </Text>
                  <Text accessibilityLanguage="hi-IN" style={[hiStyle, s.rh]}>
                    {hindi}
                  </Text>
                </Pressable>
              );
            }}
          />
          <ScrollView
            accessibilityLabel="Section index"
            showsVerticalScrollIndicator={false}
            style={s.indexScroll}
            contentContainerStyle={s.indexBar}
          >
            {sections.map((sec, sectionIndex) => (
              <Pressable
                key={sec.title}
                accessibilityRole="button"
                accessibilityLabel={`Jump to ${sec.title}`}
                onPress={() => jumpTo(sectionIndex)}
                style={s.indexItem}
              >
                <Text
                  maxFontSizeMultiplier={MAX_FONT_SCALE.fixedChrome}
                  style={{ color: c.primary, fontSize: 11, fontWeight: "700" }}
                >
                  {sec.title}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </ContentColumn>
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
  rh: { flexShrink: 1, maxWidth: "48%", textAlign: "right" },
  backBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  indexScroll: { flexGrow: 0, flexShrink: 0 },
  indexBar: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 2 },
  indexItem: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
});
