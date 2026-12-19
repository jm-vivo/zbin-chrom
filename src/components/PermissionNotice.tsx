import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { discoveryErrors, loadDemo, syncAll } from "../store";
import { Button } from "../ui/Button";

export function PermissionNotice() {
  return (
    <View
      testID="permission-notice"
      class="m-4 gap-3 rounded-(--radius) border border-warning/35 bg-warning/10 p-4"
    >
      <View class="gap-1">
        <Text class="text-sm font-semibold text-foreground">
          {t("permission.title")}
        </Text>
        <Text class="text-xs leading-5 text-muted-foreground">
          {t("permission.desc")}
        </Text>
      </View>

      <If when={discoveryErrors().length > 0}>
        <View class="gap-1 rounded-md border border-border bg-card p-2.5">
          <Each of={discoveryErrors().slice(0, 3)}>
            {(err) => (
              <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                [{err().code}] {err().path}
              </Text>
            )}
          </Each>
        </View>
      </If>

      <View class="flex-row flex-wrap gap-2">
        <Button
          testID="load-demo-btn"
          variant="primary"
          size="sm"
          label={t("actions.useDemo")}
          onPress={() => loadDemo()}
        />
        <Button
          variant="secondary"
          size="sm"
          label={t("actions.syncNow")}
          onPress={() => {
            void syncAll();
          }}
        />
      </View>
    </View>
  );
}
