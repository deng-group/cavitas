use pyo3::prelude::*;

#[pymodule]
fn _native(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add("SCHEMA", cavitas_core::SCHEMA)?;
    for (name, register) in [
        ("io", cavitas_io::python::register as fn(&Bound<'_, PyModule>) -> PyResult<()>),
        ("geometry", cavitas_geometry::python::register),
        ("store", cavitas_store::python::register),
    ] {
        let child = PyModule::new(module.py(), name)?;
        register(&child)?;
        module.add_submodule(&child)?;
    }
    Ok(())
}
