// JavaRosa, the engine of ODK Collect: `load form.xml…` opens each form, `run form.xml cases.tsv out` answers
// every case and writes which questions are relevant. See check.mjs for the file formats.
import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.javarosa.core.model.FormDef;
import org.javarosa.core.model.data.*;
import org.javarosa.core.model.instance.*;
import org.javarosa.xform.util.XFormUtils;

public class Harness {
  static FormDef open(String file) throws Exception {
    try (InputStream in = new FileInputStream(file)) {
      FormDef form = XFormUtils.getFormFromInputStream(in);
      form.initialize(true, new InstanceInitializationFactory());
      return form;
    }
  }

  // "name" or "group[1]/name"
  static TreeElement find(TreeElement root, String path) {
    TreeElement at = root;
    for (String step : path.split("/")) {
      int bracket = step.indexOf('[');
      at = bracket < 0 ? at.getFirstChild(step)
        : at.getChild(step.substring(0, bracket), Integer.parseInt(step.substring(bracket + 1, step.length() - 1)));
      if (at == null) throw new IllegalStateException("No node " + path);
    }
    return at;
  }

  static IAnswerData answer(String text, String type) {
    if (text.isEmpty()) return null;
    switch (type) {
      case "integer": return new IntegerData(Integer.parseInt(text));
      case "decimal": return new DecimalData(Double.parseDouble(text));
      case "date": return new DateData(java.sql.Date.valueOf(text));
      case "dateTime": return new DateTimeData(java.sql.Timestamp.valueOf(text.substring(0, 19).replace('T', ' ')));
      case "time": return new TimeData(java.sql.Timestamp.valueOf("1970-01-01 " + text));
      default: return new StringData(text);
    }
  }

  // relevant|value|constraint holds
  static String state(FormDef form, TreeElement root, String[] targets) {
    StringBuilder out = new StringBuilder();
    for (String target : targets) {
      TreeElement el = find(root, target.split("\\|")[0]);
      IAnswerData value = el.getValue();
      String text = value == null ? "" : value.getValue() instanceof java.util.Date
        ? new java.text.SimpleDateFormat(value instanceof DateTimeData ? "yyyy-MM-dd'T'HH:mm:ss" : value instanceof TimeData ? "HH:mm:ss" : "yyyy-MM-dd").format((java.util.Date) value.getValue())
        : value.getDisplayText().replace('\n', ' ');
      out.append(el.isRelevant() ? '1' : '0').append('|').append(text).append('|')
        .append(form.evaluateConstraint(el.getRef(), value) ? '1' : '0').append('\t');
    }
    return out.toString();
  }

  // the state on opening, then one line per case
  static void values(String[] args) throws Exception {
    FormDef form = open(args[1]);
    TreeElement root = form.getMainInstance().getRoot();
    List<String> lines = Files.readAllLines(Paths.get(args[2]));
    String[] columns = lines.get(0).isEmpty() ? new String[0] : lines.get(0).split("\t");
    String[] targets = lines.get(1).split("\t");
    try (PrintWriter out = new PrintWriter(args[3])) {
      out.println(state(form, root, targets));
      for (String line : lines.subList(2, lines.size())) {
        String[] given = line.split("\t", -1);
        for (int i = 0; i < columns.length; i++) {
          String[] column = columns[i].split("\\|");
          form.setValue(answer(given[i], column[1]), find(root, column[0]).getRef(), true);
        }
        out.println(state(form, root, targets));
      }
    }
  }

  public static void main(String[] args) throws Exception {
    if (args[0].equals("load")) {
      int failed = 0;
      for (String file : Arrays.asList(args).subList(1, args.length)) {
        try { open(file); }
        catch (Exception e) { failed++; System.out.println("JavaRosa cannot open " + file + ": " + e.getMessage()); }
      }
      System.out.println((args.length - 1 - failed) + " of " + (args.length - 1) + " forms opened");
      System.exit(failed == 0 ? 0 : 1);
    }
    if (args[0].equals("values")) { values(args); return; }
    FormDef form = open(args[1]);
    TreeElement root = form.getMainInstance().getRoot();
    List<String> lines = Files.readAllLines(Paths.get(args[2]));
    String[] columns = lines.get(0).split("\t");
    String[] targets = lines.get(1).split(",");
    try (PrintWriter out = new PrintWriter(args[3])) {
      for (String line : lines.subList(2, lines.size())) {
        String[] values = line.split("\t", -1);
        for (int i = 0; i < columns.length; i++) {
          String[] column = columns[i].split(":");
          form.setValue(answer(values[i], column[1]), find(root, column[0]).getRef(), true);
        }
        StringBuilder bits = new StringBuilder();
        for (String target : targets) bits.append(find(root, target).isRelevant() ? '1' : '0');
        out.println(bits);
      }
    }
  }
}
