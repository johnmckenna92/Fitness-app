import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  StyleProp,
  StyleSheet,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
  ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

interface BottomSheetModalProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
  backdropColor?: string;
  enableSwipeToDismiss?: boolean;
  handleColor?: string;
}

export function BottomSheetModal({
  visible,
  onClose,
  children,
  sheetStyle,
  backdropColor = "rgba(0, 0, 0, 0.65)",
  enableSwipeToDismiss = false,
  handleColor = "rgba(148, 163, 184, 0.45)",
}: BottomSheetModalProps) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const maxSheetHeight = Math.max(320, Math.round(windowHeight * 0.85));

  const [rendered, setRendered] = useState(visible);
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);

  const [backdropOpacity] = useState(() => new Animated.Value(visible ? 1 : 0));
  const [sheetTranslateY] = useState(() => new Animated.Value(visible ? 0 : windowHeight));
  const isClosingRef = useRef(false);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => enableSwipeToDismiss,
        onMoveShouldSetPanResponder: (_, gesture) =>
          enableSwipeToDismiss && gesture.dy > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => {
          if (gesture.dy > 0) {
            sheetTranslateY.setValue(gesture.dy);
          }
        },
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy > 80 || gesture.vy > 0.6) {
            onClose();
          } else {
            Animated.spring(sheetTranslateY, {
              toValue: 0,
              useNativeDriver: true,
              bounciness: 4,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(sheetTranslateY, {
            toValue: 0,
            useNativeDriver: true,
          }).start();
        },
      }),
    [enableSwipeToDismiss, sheetTranslateY, onClose]
  );

  if (visible && !rendered) {
    setRendered(true);
  }

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      setAndroidKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (visible) {
      isClosingRef.current = false;
      backdropOpacity.setValue(0);
      sheetTranslateY.setValue(windowHeight);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(sheetTranslateY, {
          toValue: 0,
          duration: 260,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (rendered && !isClosingRef.current) {
      isClosingRef.current = true;
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(sheetTranslateY, {
          toValue: windowHeight,
          duration: 210,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          isClosingRef.current = false;
          setAndroidKeyboardHeight(0);
          setRendered(false);
        }
      });
    }
  }, [visible, rendered, windowHeight, backdropOpacity, sheetTranslateY]);

  if (!rendered) return null;

  const sheetContent = (
    <Animated.View
      style={[
        styles.sheetWrapper,
        {
          maxHeight: maxSheetHeight,
          paddingBottom:
            Platform.OS === "android"
              ? androidKeyboardHeight > 0
                ? androidKeyboardHeight
                : insets.bottom
              : 0,
          transform: [{ translateY: sheetTranslateY }],
        },
        sheetStyle,
      ]}
    >
      {enableSwipeToDismiss && (
        <View style={styles.dragHandleZone} {...panResponder.panHandlers}>
          <View style={[styles.dragHandlePill, { backgroundColor: handleColor }]} />
        </View>
      )}
      {children}
    </Animated.View>
  );

  return (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <TouchableWithoutFeedback onPress={onClose}>
          <Animated.View
            style={[
              styles.backdrop,
              { backgroundColor: backdropColor, opacity: backdropOpacity },
            ]}
          />
        </TouchableWithoutFeedback>

        {Platform.OS === "ios" ? (
          <KeyboardAvoidingView
            style={styles.kav}
            behavior="padding"
            keyboardVerticalOffset={0}
          >
            {sheetContent}
          </KeyboardAvoidingView>
        ) : (
          <View style={styles.kav} pointerEvents="box-none">
            {sheetContent}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  kav: {
    width: "100%",
    justifyContent: "flex-end",
  },
  sheetWrapper: {
    width: "100%",
    flexShrink: 1,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    overflow: "hidden",
  },
  dragHandleZone: {
    width: "100%",
    minHeight: 28,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 10,
    paddingBottom: 6,
  },
  dragHandlePill: {
    width: 44,
    height: 4,
    borderRadius: 2,
  },
});

