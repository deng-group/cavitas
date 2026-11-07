"""One module per plot type, each drawing numbers it is handed into one axes.

None of them touches a store, a file or a presentation, and none sets a title: the
same function draws a cell of a composite plate and a standalone plate of that cell,
and the two would carry different titles.

Six types, each one figure of an existing published chart gallery rather than a shape
invented here: a tick donut, stacked rungs, tick rows, a dumbbell queue, a tick box
and a ridgeline. Ported from ``dftpipe/describe/plots/``, where the lengths were
measured, with the density taken on raw values because everything drawn here is a
distance in ångströms and one of them is signed.
"""
