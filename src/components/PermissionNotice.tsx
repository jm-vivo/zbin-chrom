import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  bridgeStatus, discoveryErrors, openSystemPrivacySettings,
  pickAndImportFiles, prepareExtensionInstall, setActivePage,
} from "../store";
import { Button } from "../ui/Button";

export function PermissionNotice() {
  return (
    <View testID="permission-notice" class="gap-4 rounded-2xl border border-card bg-card/80 p-5">
      <View class="gap-2">
        <Text class="text-base font-semibold text-foreground">{t("permission.title")}</Text>
        <Text class="text-sm leading-5 text-muted-foreground">{t("permission.desc")}</Text>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Button testID="pick-import-btn" variant="primary" size="sm"
          label={t("actions.import")} onPress={() => void pickAndImportFiles()} />
      </View>
      <View class="gap-2">
        <If when={discoveryErrors().length > 0}>
          <Text class="text-xs text-muted-foreground">
            {t("permission.blocked", { count: discoveryErrors().length })}
          </Text>
        </If>
        <View class="flex-row flex-wrap items-center gap-2">
          <If when={discoveryErrors().length > 0}>
            <Button testID="open-privacy-btn" variant="ghost" size="sm"
              label={t("permission.access")} onPress={() => void openSystemPrivacySettings()} />
          </If>
          <Button variant="ghost" size="sm" label={t("permission.guide")} onPress={() => setActivePage("sources")} />
        </View>
      </View>
    </View>
  );
}

export function ExtensionGuide(props: { x?: boolean }) {
  return (
    <View class="gap-4 px-4 py-5">
      <Text class="text-base font-semibold text-foreground">{t("permission.extension")}</Text>
      <View class="gap-4 rounded-xl bg-mist p-3">
        <Each of={["prepare", "install", "connect"] as const}>
          {(step) => (
            <View class="gap-1">
              <Text class="text-xs font-semibold text-primary">{t(`permission.${step()}`)}</Text>
              <Text class="text-xs leading-5 text-sidebar-foreground">
                {props.x && step() === "connect" ? t("x.how") : t(`permission.${step()}Hint`)}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Button testID="prepare-extension-btn" variant="primary" size="sm"
        label={t("permission.folder")} onPress={() => void prepareExtensionInstall()} />
      <Text class="text-center text-xs text-muted-foreground">
        {bridgeStatus() === "ready"
          ? t("permission.ready")
          : bridgeStatus() === "starting"
            ? t("permission.starting")
            : bridgeStatus() === "unavailable"
              ? t("permission.unavailable")
              : t("permission.waiting")}
      </Text>
    </View>
  );
}
