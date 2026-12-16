## GUI Development Guidelines

Visual quality and usability are first-class requirements,
not optional refinements.

A functionally correct GUI is not sufficient to consider
a task complete.

When implementing or modifying a GUI:

- Consider the overall visual composition before implementing
  individual components.
- Maintain consistent spacing, alignment, typography and sizing.
- Establish a clear visual hierarchy.
- Group related controls logically and visually.
- Avoid unnecessary borders, cards and decorative elements.
- Avoid excessive whitespace and unnecessarily large controls.
- Preserve the existing application's visual language.
- Consider the user's typical workflow and interaction patterns.
- Prefer reusable components and centralized design tokens.

### Visual validation

Whenever technically possible:

1. Run the application.
2. Capture and inspect screenshots of the affected views.
3. Evaluate the interface from a user's perspective.
4. Identify visual inconsistencies, awkward positioning,
   disproportionate elements and alignment issues.
5. Refine the implementation before completing the task.

Successful compilation and passing functional tests alone
do not constitute successful GUI implementation.
