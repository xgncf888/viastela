import { useState } from 'react';
import { router } from 'expo-router';

import { readStoredSupabaseDraft } from '@/config/env';
import { validateSupabaseConfig } from '@/core/supabase-config';
import { applyCustomSupabaseConfig, enterLocalMode } from '@/data/auth';
import { Button } from '@/ui/Button';
import { Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { TextField } from '@/ui/TextField';
import { showToast } from '@/ui/toast';

/** Development-only block under the login card: local mode and a custom Supabase project. */
export function LoginDevExtras() {
  const storedSupabase = readStoredSupabaseDraft();
  const storedVerdict =
    storedSupabase.url || storedSupabase.anonKey
      ? validateSupabaseConfig(storedSupabase.url, storedSupabase.anonKey)
      : null;
  const [showCloudConfig, setShowCloudConfig] = useState(false);
  const [customUrl, setCustomUrl] = useState(storedSupabase.url);
  const [customKey, setCustomKey] = useState(storedSupabase.anonKey);
  const [urlError, setUrlError] = useState<string | null>(
    storedVerdict && !storedVerdict.ok ? storedVerdict.urlError : null,
  );
  const [keyError, setKeyError] = useState<string | null>(
    storedVerdict && !storedVerdict.ok ? storedVerdict.keyError : null,
  );
  function onEnterLocalOnly() {
    enterLocalMode();
    router.replace('/');
  }

  function onSaveCloudConfig() {
    const verdict = validateSupabaseConfig(customUrl, customKey);
    if (!verdict.ok) {
      setUrlError(verdict.urlError);
      setKeyError(verdict.keyError);
      return;
    }
    const saved = applyCustomSupabaseConfig(verdict.url, verdict.anonKey);
    if (!saved) {
      setUrlError('只接受 https 地址');
      setKeyError('只接受 sb_publishable_ 或 anon 公钥');
      return;
    }
    setUrlError(null);
    setKeyError(null);
    setShowCloudConfig(false);
    showToast({ text: '已保存云端 Supabase 配置' });
  }

  return (
      <Stack gap="sm">
        <Button label="先不登录，直接用" variant="ghost" onPress={onEnterLocalOnly} />
        <Text variant="muted">数据只存在这台设备上，不会同步。清除浏览器数据或卸载后无法恢复。</Text>
        <Button
          label={showCloudConfig ? '收起云端连接配置' : '配置云端 Supabase 地址与 Key'}
          variant="ghost"
          onPress={() => setShowCloudConfig((prev) => !prev)}
        />
        {showCloudConfig ? (
          <Stack gap="sm">
            <TextField
              label="SUPABASE URL"
              value={customUrl}
              onChangeText={(next) => {
                setCustomUrl(next);
                setUrlError(null);
              }}
              placeholder="https://your-project.supabase.co"
              autoCapitalize="none"
              error={urlError}
            />
            <TextField
              label="SUPABASE ANON KEY"
              value={customKey}
              onChangeText={(next) => {
                setCustomKey(next);
                setKeyError(null);
              }}
              placeholder="sb_publishable_…"
              autoCapitalize="none"
              secureTextEntry
              error={keyError}
            />
            <Button label="保存云端配置" variant="secondary" fill onPress={onSaveCloudConfig} />
          </Stack>
        ) : null}
      </Stack>
  );
}
