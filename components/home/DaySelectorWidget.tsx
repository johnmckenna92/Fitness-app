import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import {
  getLocalDateString,
  parseLocalDateString,
} from "../../services/dailyLogsService";
import { useAppStore } from "../../store/useAppStore";
import { BottomSheetModal } from "../BottomSheetModal";

export interface DaySelectorWidgetProps {
  windowDays?: number;
  sticky?: boolean;
  allowFutureDays?: boolean;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CALENDAR_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function DaySelectorWidget({
  windowDays = 7,
  allowFutureDays = false,
}: DaySelectorWidgetProps) {
  const { colors, isDark } = useTheme();
  const selectedDate = useAppStore((s) => s.selectedDate);
  const setSelectedDate = useAppStore((s) => s.setSelectedDate);

  const todayStr = getLocalDateString();
  const [weekOffset, setWeekOffset] = useState(0);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() =>
    parseLocalDateString(selectedDate || todayStr)
  );

  const days = useMemo(() => {
    const count = Math.max(5, Math.min(7, windowDays));
    const anchor = parseLocalDateString(todayStr);
    anchor.setDate(anchor.getDate() + weekOffset * 7);

    const list: { dateStr: string; dayLabel: string; dayNum: number; isFuture: boolean; isToday: boolean }[] = [];
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(anchor);
      d.setDate(anchor.getDate() - i);
      const dateStr = getLocalDateString(d);
      list.push({
        dateStr,
        dayLabel: WEEKDAY_SHORT[d.getDay()],
        dayNum: d.getDate(),
        isFuture: dateStr > todayStr,
        isToday: dateStr === todayStr,
      });
    }
    return list;
  }, [todayStr, weekOffset, windowDays]);

  const monthHeader = useMemo(() => {
    const parsed = parseLocalDateString(selectedDate || todayStr);
    return parsed.toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
    });
  }, [selectedDate, todayStr]);

  const calendarCells = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDay = new Date(year, month, 1, 12, 0, 0);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: ({ dateStr: string; dayNum: number; isFuture: boolean; isToday: boolean } | null)[] = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(year, month, d, 12, 0, 0);
      const dateStr = getLocalDateString(dateObj);
      cells.push({
        dateStr,
        dayNum: d,
        isFuture: dateStr > todayStr,
        isToday: dateStr === todayStr,
      });
    }
    return cells;
  }, [calendarMonth, todayStr]);

  const calendarMonthTitle = calendarMonth.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  const handleOpenCalendar = () => {
    setCalendarMonth(parseLocalDateString(selectedDate || todayStr));
    setCalendarOpen(true);
  };

  const handleSelectCalendarDate = (dateStr: string) => {
    setSelectedDate(dateStr);
    const todayDate = parseLocalDateString(todayStr);
    const pickedDate = parseLocalDateString(dateStr);
    const diffDays = Math.round(
      (pickedDate.getTime() - todayDate.getTime()) / (24 * 60 * 60 * 1000)
    );
    setWeekOffset(diffDays >= 0 ? 0 : Math.ceil(diffDays / 7));
    setCalendarOpen(false);
  };

  const activePillTextColor = "#ffffff";

  return (
    <>
      <View
        style={[
          styles.container,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <View style={styles.topRow}>
          <TouchableOpacity
            onPress={handleOpenCalendar}
            activeOpacity={0.75}
            style={styles.monthTrigger}
            accessibilityLabel="Open calendar date picker"
          >
            <Calendar size={15} color={colors.primaryText} />
            <Text style={[styles.monthLabel, { color: colors.text }]}>
              {monthHeader}
            </Text>
            <ChevronDown size={15} color={colors.textMuted} />
          </TouchableOpacity>

          <View style={styles.controlsRow}>
            {selectedDate !== todayStr && (
              <TouchableOpacity
                onPress={() => {
                  setSelectedDate(todayStr);
                  setWeekOffset(0);
                }}
                activeOpacity={0.8}
                style={[
                  styles.backToTodayPill,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                  },
                ]}
                accessibilityLabel="Back to Today"
              >
                <Text style={[styles.backToTodayText, { color: colors.primaryText }]}>
                  Back to Today
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
            onPress={() => setWeekOffset((w) => w - 1)}
            activeOpacity={0.75}
            style={[
              styles.navBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
            accessibilityLabel="Previous week"
          >
            <ChevronLeft size={16} color={colors.textSecondary} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              if (allowFutureDays || weekOffset < 0) {
                setWeekOffset((w) => w + 1);
              }
            }}
            disabled={!allowFutureDays && weekOffset >= 0}
            activeOpacity={0.75}
            style={[
              styles.navBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                opacity: !allowFutureDays && weekOffset >= 0 ? 0.35 : 1,
              },
            ]}
            accessibilityLabel="Next week"
          >
            <ChevronRight size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.pillsRow}>
        {days.map((item) => {
          const isSelected = item.dateStr === selectedDate;
          const isDisabled = !allowFutureDays && item.isFuture;

          return (
            <TouchableOpacity
              key={item.dateStr}
              disabled={isDisabled}
              activeOpacity={0.8}
              onPress={() => setSelectedDate(item.dateStr)}
              style={[
                styles.dayPill,
                {
                  backgroundColor: isSelected
                    ? colors.primary
                    : colors.surfaceSubtle,
                  borderColor: isSelected
                    ? colors.primary
                    : item.isToday
                      ? colors.primaryDark
                      : colors.borderSubtle,
                  opacity: isDisabled ? 0.35 : 1,
                },
              ]}
            >
                <Text
                  style={[
                    styles.dayLabel,
                    { color: isSelected ? activePillTextColor : colors.textMuted },
                  ]}
                >
                  {item.dayLabel}
                </Text>
                <Text
                  style={[
                    styles.dayNum,
                    { color: isSelected ? activePillTextColor : colors.text },
                  ]}
                >
                  {item.dayNum}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <BottomSheetModal visible={calendarOpen} onClose={() => setCalendarOpen(false)}>
        <View
          style={[
            styles.calendarSheet,
            { backgroundColor: colors.surface, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.calendarHeader}>
            <TouchableOpacity
              onPress={() =>
                setCalendarMonth(
                  (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1, 12, 0, 0)
                )
              }
              style={[styles.navBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            >
              <ChevronLeft size={16} color={colors.text} />
            </TouchableOpacity>

            <Text style={[styles.calendarTitle, { color: colors.text }]}>
              {calendarMonthTitle}
            </Text>

            <View style={styles.controlsRow}>
              <TouchableOpacity
                onPress={() =>
                  setCalendarMonth(
                    (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1, 12, 0, 0)
                  )
                }
                style={[styles.navBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <ChevronRight size={16} color={colors.text} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setCalendarOpen(false)}
                style={[styles.navBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <X size={16} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.calendarWeekRow}>
            {CALENDAR_WEEKDAYS.map((wd) => (
              <Text key={wd} style={[styles.calendarWeekday, { color: colors.textMuted }]}>
                {wd}
              </Text>
            ))}
          </View>

          <View style={styles.calendarGrid}>
            {calendarCells.map((cell, idx) => {
              if (!cell) {
                return <View key={`empty-${idx}`} style={styles.calendarCell} />;
              }
              const isSelected = cell.dateStr === selectedDate;
              const isDisabled = !allowFutureDays && cell.isFuture;
              return (
                <TouchableOpacity
                  key={cell.dateStr}
                  disabled={isDisabled}
                  onPress={() => handleSelectCalendarDate(cell.dateStr)}
                  activeOpacity={0.75}
                  style={[
                    styles.calendarCell,
                    {
                      backgroundColor: isSelected
                        ? colors.primary
                        : cell.isToday
                          ? colors.primarySoft
                          : "transparent",
                      borderColor: cell.isToday && !isSelected ? colors.primary : "transparent",
                      borderWidth: cell.isToday && !isSelected ? 1 : 0,
                      opacity: isDisabled ? 0.3 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.calendarDayText,
                      {
                        color: isSelected
                          ? "#ffffff"
                          : cell.isToday
                            ? colors.primaryText
                            : colors.text,
                      },
                    ]}
                  >
                    {cell.dayNum}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity
            onPress={() => handleSelectCalendarDate(todayStr)}
            activeOpacity={0.85}
            style={[styles.jumpTodayBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.jumpTodayText}>Jump to Today</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </>
  );
}
const styles = StyleSheet.create({
  container: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  monthTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
    paddingRight: 8,
  },
  monthLabel: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
    letterSpacing: -0.2,
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  backToTodayPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    marginRight: 2,
  },
  backToTodayText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
  },
  navBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pillsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 6,
  },
  dayPill: {
    flex: 1,
    minHeight: 56,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    gap: 2,
  },
  dayLabel: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  dayNum: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
  calendarSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    paddingBottom: 28,
    gap: 14,
  },
  calendarHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  calendarTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 16,
  },
  calendarWeekRow: {
    flexDirection: "row",
  },
  calendarWeekday: {
    flex: 1,
    textAlign: "center",
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
    textTransform: "uppercase",
  },
  calendarGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  calendarCell: {
    width: "14.2857%",
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 2,
  },
  calendarDayText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
  jumpTodayBtn: {
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  jumpTodayText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
    color: "#ffffff",
  },
});
