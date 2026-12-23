import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Icon } from './Icon';
import { getTheme } from '../src/utils';

interface CameraCaptureModalProps {
  visible: boolean;
  onClose: () => void;
  onCapture: (uri: string) => void;
  isDarkMode: boolean;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  visible,
  onClose,
  onCapture,
  isDarkMode,
}) => {
  const [preview, setPreview] = useState<string | null>(null);
  const cameraRef = useRef<any>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [isCapturing, setIsCapturing] = useState(false);

  useEffect(() => {
    if (!visible) setPreview(null);
    if (visible && permission && !permission.granted) {
      requestPermission();
    }
  }, [visible, permission, requestPermission]);

  const handleCapture = async () => {
    if (!cameraRef.current || isCapturing) return;
    setIsCapturing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.7,
        skipProcessing: true,
      });
      if (photo?.uri) {
        setPreview(photo.uri);
      }
    } catch (err) {
      console.warn('Failed to capture photo:', err);
    } finally {
      setIsCapturing(false);
    }
  };

  const theme = getTheme(isDarkMode);

  return (
    <Modal visible={visible} transparent={false} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        {preview ? (
          <View style={{ flex: 1, paddingHorizontal: 18, paddingVertical: 46, gap: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 23, fontWeight: '800' }}>Photo preview</Text>
              <TouchableOpacity onPress={onClose} accessibilityLabel="Close preview" hitSlop={12}>
                <Icon name="close" size={24} color={theme.text} />
              </TouchableOpacity>
            </View>
            <Image source={{ uri: preview }} resizeMode="contain" style={{ flex: 1, borderRadius: 16 }} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity onPress={() => setPreview(null)} style={{ flex: 1, padding: 16, borderRadius: 14, backgroundColor: theme.surfaceAlt }}>
                <Text style={{ textAlign: 'center', fontWeight: '700', color: theme.text }}>Retake</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => onCapture(preview)} style={{ flex: 1, padding: 16, borderRadius: 14, backgroundColor: theme.primary }}>
                <Text style={{ textAlign: 'center', fontWeight: '700', color: 'white' }}>Use photo</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : permission?.granted ? (
          <CameraView ref={cameraRef} style={styles.camera} facing="back">
            <View style={styles.topBar}>
              <TouchableOpacity onPress={onClose} style={[styles.iconButton, { backgroundColor: theme.surface }]}>
                <Icon name="close" size={22} color={theme.text} />
              </TouchableOpacity>
            </View>
            <View style={styles.controls}>
              <TouchableOpacity
                onPress={handleCapture}
                disabled={isCapturing}
                style={[
                  styles.shutter,
                  { backgroundColor: isCapturing ? '#94A3B8' : theme.primary },
                ]}
              />
            </View>
          </CameraView>
        ) : permission ? (
          <View style={styles.permissionContainer}>
            <Text style={[styles.permissionText, { color: theme.text }]}>
              Camera permission is required to take photos.
            </Text>
            <TouchableOpacity
              onPress={requestPermission}
              style={[styles.permissionButton, { backgroundColor: theme.primary }]}
            >
              <Text style={styles.permissionButtonText}>Grant Permission</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onClose} style={styles.permissionCancel}>
              <Text style={[styles.permissionCancelText, { color: theme.textSecondary }]}>Close</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.permissionContainer}>
            <ActivityIndicator size="large" color={theme.primary} />
            <Text style={[styles.permissionText, { color: theme.textSecondary }]}>
              Checking camera permission...
            </Text>
          </View>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  camera: {
    flex: 1,
  },
  topBar: {
    position: 'absolute',
    top: 40,
    left: 16,
    zIndex: 2,
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controls: {
    position: 'absolute',
    bottom: 40,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 6,
    borderColor: '#fff',
  },
  permissionContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 16,
  },
  permissionText: {
    fontSize: 16,
    textAlign: 'center',
  },
  permissionButton: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
  },
  permissionButtonText: {
    color: '#fff',
    fontWeight: '600',
  },
  permissionCancel: {
    paddingVertical: 8,
  },
  permissionCancelText: {
    fontSize: 14,
  },
});
