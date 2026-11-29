import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import com.android.uiautomator.core.UiDevice;
import com.android.uiautomator.testrunner.UiAutomatorTestCase;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

/**
 * Prints the active window's whole accessibility tree, as an accessibility
 * service such as TalkBack gets it: every node, including the ones marked not
 * visible to the user, which `uiautomator dump` skips with their subtree.
 */
public class A11yDump extends UiAutomatorTestCase {
  public void testDump() throws Exception {
    UiDevice device = getUiDevice();
    Field bridgeField = UiDevice.class.getDeclaredField("mUiAutomationBridge");
    bridgeField.setAccessible(true);
    Object bridge = bridgeField.get(device);
    UiAutomation automation = null;
    for (Class<?> c = bridge.getClass(); c != null && automation == null; c = c.getSuperclass()) {
      for (Field f : c.getDeclaredFields()) {
        if (UiAutomation.class.isAssignableFrom(f.getType())) {
          f.setAccessible(true);
          automation = (UiAutomation) f.get(bridge);
        }
      }
    }
    AccessibilityNodeInfo root = automation.getRootInActiveWindow();
    StringBuilder out = new StringBuilder();
    print(root, 0, out);
    Bundle result = new Bundle();
    System.out.println("A11Y-BEGIN");
    System.out.println(out);
    System.out.println("A11Y-END");
  }

  private static void print(AccessibilityNodeInfo node, int depth, StringBuilder out) {
    if (node == null) return;
    Rect bounds = new Rect();
    node.getBoundsInScreen(bounds);
    boolean interesting = node.getContentDescription() != null || node.getText() != null
        || node.isCheckable() || node.isClickable() || node.getStateDescription() != null;
    if (interesting) {
      out.append(depth).append(' ')
          .append(node.getClassName())
          .append(" | text=").append(node.getText())
          .append(" | desc=").append(node.getContentDescription())
          .append(" | state=").append(node.getStateDescription())
          .append(" | role=").append(node.getExtras().getCharSequence("AccessibilityNodeInfo.roleDescription"))
          .append(" | checkable=").append(node.isCheckable())
          .append(" checked=").append(node.isChecked())
          .append(" clickable=").append(node.isClickable())
          .append(" enabled=").append(node.isEnabled())
          .append(" selected=").append(node.isSelected())
          .append(" heading=").append(node.isHeading())
          .append(" focusable=").append(node.isScreenReaderFocusable())
          .append(" visible=").append(node.isVisibleToUser())
          .append(' ').append(bounds.toShortString())
          .append('\n');
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      print(node.getChild(i), depth + 1, out);
    }
  }
}
