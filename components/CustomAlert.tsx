import React, { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import { FONT_FAMILY } from "../constants/Typography";
import { useTheme } from "../ctx/ThemeContext";
import { computeSafeMaxFontScale } from "./ui/AppText";

export interface CustomAlertButton {
  text: string;
  onPress?: () => void | Promise<void>;
  style?: "default" | "cancel" | "destructive";
}

export interface CustomAlertProps {
  visible: boolean;
  title?: string;
  message?: string;
  buttons?: CustomAlertButton[];
  buttonText?: string;
  onClose: () => void;
}

type GlobalAlertState = {
  visible: boolean;
  title?: string;
  message?: string;
  buttons?: CustomAlertButton[];
};

let globalAlertListener: ((state: GlobalAlertState) => void) | null = null;

export function showAppAlert(
  title: string,
  message?: string,
  buttons?: CustomAlertButton[]
) {
  if (globalAlertListener) {
    globalAlertListener({
      visible: true,
      title,
      message,
      buttons: buttons && buttons.length > 0 ? buttons : [{ text: "OK" }],
    });
  } else {
    console.warn("GlobalAlert is not mounted in the component hierarchy.");
  }
}

export function GlobalAlert() {
  const [alertState, setAlertState] = useState<GlobalAlertState>({
    visible: false,
  });

  useEffect(() => {
    globalAlertListener = (state) => setAlertState(state);
    return () => {
      globalAlertListener = null;
    };
  }, []);

  const handleClose = () => {
    setAlertState((prev) => ({ ...prev, visible: false }));
  };

  return (
    <CustomAlert
      visible={alertState.visible}
      title={alertState.title}
      message={alertState.message}
      buttons={alertState.buttons}
      onClose={handleClose}
    />
  );
}

export function CustomAlert({
  visible,
  title,
  message,
  buttons,
  buttonText = "OK",
  onClose,
}: CustomAlertProps) {
  const { colors, scaledFont, textScaleMultiplier } = useTheme();
  const maxFont = computeSafeMaxFontScale(textScaleMultiplier);

  const resolvedButtons: CustomAlertButton[] =
    buttons && buttons.length > 0
      ? buttons
      : [{ text: buttonText, onPress: onClose, style: "default" }];

  return (
    <Modal
      transparent
      animationType="fade"
      statusBarTranslucent
      visible={visible}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
            },
          ]}
        >
          {Boolean(title) && (
            <Text
              maxFontSizeMultiplier={maxFont}
              style={[
                styles.title,
                {
                  color: colors.text,
                  fontSize: scaledFont(18),
                  lineHeight: scaledFont(24),
                },
              ]}
            >
              {title}
            </Text>
          )}
          {Boolean(message) && (
            <Text
              maxFontSizeMultiplier={maxFont}
              style={[
                styles.message,
                {
                  color: colors.textSecondary,
                  fontSize: scaledFont(14),
                  lineHeight: scaledFont(21),
                },
              ]}
            >
              {message}
            </Text>
          )}

          <View
            style={[
              styles.buttonRow,
              resolvedButtons.length > 2 && styles.buttonCol,
            ]}
          >
            {resolvedButtons.map((btn, index) => {
              const isCancel = btn.style === "cancel";
              const isDestructive = btn.style === "destructive";

              const btnBg = isCancel
                ? colors.surfaceSubtle
                : isDestructive
                ? colors.destructive
                : colors.primary;
              const btnBorder = isCancel ? colors.borderSubtle : btnBg;
              const btnTextColor = isCancel
                ? colors.textSecondary
                : isDestructive
                ? "#ffffff"
                : colors.onPrimary;

              return (
                <TouchableOpacity
                  key={`${btn.text}-${index}`}
                  style={[
                    styles.button,
                    {
                      backgroundColor: btnBg,
                      borderColor: btnBorder,
                      borderWidth: isCancel ? 1 : 0,
                    },
                    resolvedButtons.length <= 2 && { flex: 1 },
                  ]}
                  activeOpacity={0.8}
                  onPress={() => {
                    const handler = btn.onPress;
                    onClose();
                    if (handler) {
                      setTimeout(() => {
                        void handler();
                      }, 0);
                    }
                  }}
                >
                  <Text
                    maxFontSizeMultiplier={maxFont}
                    style={[
                      styles.buttonText,
                      {
                        color: btnTextColor,
                        fontSize: scaledFont(14),
                      },
                    ]}
                  >
                    {btn.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

export default CustomAlert;

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderWidth: 1,
    borderRadius: 24,
    padding: 22,
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 18,
    elevation: 12,
    zIndex: 2,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    marginBottom: 8,
    textAlign: "center",
    letterSpacing: -0.3,
  },
  message: {
    fontFamily: FONT_FAMILY.regular,
    marginBottom: 22,
    textAlign: "center",
  },
  buttonRow: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  buttonCol: {
    flexDirection: "column",
  },
  button: {
    borderRadius: 14,
    minHeight: 46,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: {
    fontFamily: FONT_FAMILY.extrabold,
    letterSpacing: 0.2,
  },
});
