"""Generate stored native-reader/scene expectations; never used by the app."""
from pathlib import Path
import json
import sys
root = Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root))
import numpy as np
from pymatgen.core import Structure, Lattice, Element
from pymatgen.io.vasp import Poscar
import ase.io
import cavitas
from cavitas.studio import stream_serving
# Oracle construction needs no live route or encode-ahead worker.
stream_serving.standalone_url=lambda:"/frames"
stream_serving.register=lambda stream:None
from cavitas.bonding import DEFAULT
from cavitas.studio.contacts import element_radii
from cavitas.studio.document_codec import packed

root = Path(__file__).resolve().parents[2]
out = root / "desktop/fixtures"
out.mkdir(exist_ok=True)
# The exact existing policy is data shared by native construction, not a new rule.
elements = list(json.loads((root / "cavitas/data/cordero-2008.json").read_text())["radii"])
data = {"bonding": {**DEFAULT.to_dict(), "sha256": DEFAULT.sha256,
                     "description": DEFAULT.description, "strainReference": "pair median in this frame"},
        "radii": element_radii(elements),
        "elements": {s: {"metal": Element(s).is_metal, "centre": Element(s).is_metal or Element(s).is_metalloid, "electronegativity": float(Element(s).X) if np.isfinite(Element(s).X) else 0.0,
                           "mass": float(Element(s).atomic_mass),
                           "cutoffRadius": float(DEFAULT.cutoff(s,s))/2 if not Element(s).is_metal else 0}
                     for s in elements},
        "cutoffs": {f"{a}-{b}": DEFAULT.cutoff(a,b) for a in elements for b in elements}}
# A dummy atom (`X`, cavitas.radii.DUMMY_SYMBOL) is no element: it never bonds and has no contact radius.
data["elements"]["X"] = {"metal": False, "centre": False, "electronegativity": 0.0, "mass": 0.0, "cutoffRadius": 0.0}
data["cutoffs"].update({key: 0.0 for a in [*elements, "X"] for key in (f"{a}-X", f"X-{a}")})
(root / "rust/cavitas-scene/src/chemistry.json").write_text(json.dumps(data, separators=(",", ":")))
(root / "rust/cavitas-io/src/desktop/order.rs").write_text("// Electronegativity order from pymatgen's installed element table; fixture generator records its source.\npub const ORDER: [f64;119] = [0.0," + ",".join(str(float(Element.from_Z(z).X)) if np.isfinite(Element.from_Z(z).X) else "0.0" for z in range(1,119)) + "];\n")
alf = Structure.from_file(root / "sample_data/Al_0co2-1.cif") * (3,3,3)
dense = Structure(Lattice([[5.1,0,0],[1.3,4.9,0],[-0.7,1.1,5.5]]), ["Al","O","Si","O","O","O"],
                  [[0,0,0],[.2,.1,.2],[.5,.5,.5],[.8,.7,.5],[.5,.1,.8],[.2,.8,.7]])
rng = np.random.default_rng(314159)
disorder = Structure(Lattice([[12.,0,0],[2.,11.,0],[-1.,.5,13.]]),
                     ["C","H","O","Al"] * 20, rng.random((80,3)))
expect = []
for name, structure in [("alf-3x3x3",alf),("triclinic",dense),("disordered",disorder)]:
    path = out / f"{name}.vasp"
    Poscar(structure, sort_structure=False).write_file(path)
    parsed = Structure.from_file(path)
    view = cavitas.View(parsed,cavities=[])
    document = view.document
    document.pop("launch", None)
    (out/f"{name}.expected.json").write_text(json.dumps(document,default=lambda v:v.tolist(),separators=(",",":")))
    expect.append({"path":path.name,"frames":[{"positions":parsed.cart_coords.tolist(),
                   "cell":parsed.lattice.matrix.tolist(),"species":[s.specie.symbol for s in parsed],"ids":list(range(len(parsed)))}]})
# CIF includes real symmetry expansion; its expected orientation/order are pymatgen's.
for filename in ["Al_0co2-1.cif"]:
    path=root/"sample_data"/filename
    s=Structure.from_file(path)
    expect.append({"path":"../../sample_data/"+filename,"frames":[{"positions":s.cart_coords.tolist(),"cell":s.lattice.matrix.tolist(),"species":[site.specie.symbol for site in s],"ids":list(range(len(s)))}]})
# A changing triclinic run with explicit persistent IDs, against ASE's file reader.
frames=[]
from ase import Atoms
for f in range(4):
    atoms=Atoms("COH",positions=[[1+f*.1,2,3],[2,3,4],[3,4,5]],cell=[[8+f*.01,0,0],[1,9,0],[.5,1,10]],pbc=True)
    atoms.set_array("id",np.array([21,7,91]))
    frames.append(atoms)
path=out/"variable.extxyz";ase.io.write(path,frames)
expect.append({"path":path.name,"frames":[{"positions":s.positions.tolist(),"cell":s.cell.array.tolist(),"species":s.get_chemical_symbols(),"ids":s.arrays["id"].tolist()} for s in ase.io.read(path,index=":")]})
# The Python oracle also writes a plain XYZ and a multi-model PDB.
for ext in ["xyz","pdb"]:
    path=out/f"molecule.{ext}";ase.io.write(path,frames[:2],format="xyz" if ext=="xyz" else "proteindatabank")
    parsed=ase.io.read(path,index=":")
    expect.append({"path":path.name,"frames":[{"positions":s.positions.tolist(),"cell":s.cell.array.tolist() if s.cell.rank else None,"species":s.get_chemical_symbols(),"ids":list(range(len(s))) if ext=="xyz" else list(range(1,len(s)+1))} for s in parsed]})
(out/"readers.expected.json").write_text(json.dumps(expect,separators=(",",":")))
print(json.dumps({"structures":3,"readerFiles":len(expect)}))

# Kernel byte oracle, including a diffusing finite molecule and three chunks.
from cavitas.studio.streams import FrameStream
reference = np.array([[1.,1.,1.],[1.7,1.,1.],[4.,4.,4.]])
coordinates = np.stack([reference + [[f*.18,0,0],[f*.18,0,0],[.05*np.sin(f),0,0]] for f in range(137)])
runframes = [Atoms("HHC", positions=p, cell=np.eye(3)*12,pbc=True) for p in coordinates]
ase.io.write(out/"stream.extxyz",runframes)
# Text precision is the reader's oracle, rather than the pre-serialization arrays.
coordinates=np.stack([a.positions for a in ase.io.read(out/"stream.extxyz",index=":")])
stream=FrameStream(Lattice.cubic(12),coordinates,reference,((0,1),))
streamdir=out/"stream-bytes";streamdir.mkdir(exist_ok=True)
for kind,a,b in [("chunk",0,0),("chunk",1,0),("chunk",2,0),("frame",130,0),("shifts",2,0),("gaps",2,0),("whole-cvw2",130,0),("boxes-cvb1",2,0)]:
    path=streamdir/kind/str(a)/str(b);path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(stream.piece((kind,a,b)))
(out/"stream-layout.expected.json").write_text(json.dumps(stream.document([])))

# Each remaining file format is compared with an independent Python reader.
from pymatgen.io.vasp.outputs import Xdatcar
from pymatgen.io.cif import CifWriter
cifpath=out/"triclinic.cif";CifWriter(dense).write_file(cifpath)
s=Structure.from_file(cifpath)
expect.append({"path":cifpath.name,"frames":[{"positions":s.cart_coords.tolist(),"cell":s.lattice.matrix.tolist(),"species":[a.specie.symbol for a in s],"ids":list(range(len(s)))}]})
datafile=out/"molecule.data";ase.io.write(datafile,frames[0],format="lammps-data",atom_style="atomic",masses=True)
s=ase.io.read(datafile,format="lammps-data",atom_style="atomic")
expect.append({"path":datafile.name,"frames":[{"positions":s.positions.tolist(),"cell":s.cell.array.tolist(),"species":s.get_chemical_symbols(),"ids":list(range(1,len(s)+1))}]})
dump=out/"variable.dump";text=""
for f in range(3):
    text+=f"ITEM: TIMESTEP\n{f}\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS xy xz yz pp pp pp\n0 {9+f*.01} 1\n0 10 0\n0 11 0\nITEM: ATOMS id element x y z\n"
    for i,symbol in [(21,"C"),(7,"O"),(91,"H")]:text+=f"{i} {symbol} {i*.01+f*.1} 2 3\n"
dump.write_text(text)
parsed=ase.io.read(dump,index=":",format="lammps-dump-text")
expect.append({"path":dump.name,"frames":[{"positions":s.positions.tolist(),"cell":s.cell.array.tolist(),"species":s.get_chemical_symbols(),"ids":[7,21,91]} for s in parsed]})
xdat=out/"XDATCAR";header="test\n1\n8 0 0\n1 9 0\n.5 1 10\nC O H\n1 1 1\n"
xdat.write_text(header+"Direct configuration=1\n.1 .2 .3\n.2 .3 .4\n.3 .4 .5\nDirect configuration=2\n.11 .2 .3\n.21 .3 .4\n.31 .4 .5\n")
parsed=Xdatcar(xdat).structures
expect.append({"path":xdat.name,"frames":[{"positions":s.cart_coords.tolist(),"cell":s.lattice.matrix.tolist(),"species":[a.specie.symbol for a in s],"ids":list(range(len(s)))} for s in parsed]})
# XTC's <=9-site form is uncompressed XDR: produce known f32 nanometres,
# then ask cavitas's existing Python-accessible reader (no MDAnalysis import).
import struct
xtc=out/"molecule.xtc"
raw=bytearray()
xtc_expected=[]
for f in range(3):
    nm=np.array([[1+f*.1,2,3],[2,3,4],[3,4,5]],np.float32)/np.float32(10)
    box=(np.eye(3,dtype=np.float32)*np.float32(1.2)).reshape(-1)
    raw.extend(struct.pack(">iiif9fi",1995,3,f,float(f),*box,3))
    raw.extend(nm.astype(">f4").tobytes())
    xtc_expected.append((nm*np.float32(10)).astype(float))
xtc.write_bytes(raw)
from cavitas.studio.readers import _native_io
native=_native_io()
if native is not None:
    own=native.open_frames(str(xtc))
    assert len(own)==3
    for at,p in enumerate(xtc_expected):
        np.testing.assert_array_equal(own[at],p)
    print("XTC: existing cavitas Python-accessible reader agrees with XDR fixture")
else:
    print("XTC: Python native reader unavailable; expectations use the independent uncompressed XDR specification")
expect.append({"path":xtc.name,"topology":"molecule.pdb","frames":[{"positions":p.tolist(),"cell":(box.reshape(3,3)*np.float32(10)).astype(float).tolist(),"species":["C","O","H"],"ids":[1,2,3]} for p in xtc_expected]})
(out/"readers.expected.json").write_text(json.dumps(expect,separators=(",",":")))
from importlib.metadata import version
(out/"oracle-versions.json").write_text(json.dumps({k:version(k) for k in ["pymatgen-core","ase","numpy"]},indent=2)+"\n")
print(json.dumps({"readerFiles":len(expect),"streamSamples":8}))

# Frozen, attributed space-group data for CIFs that omit explicit operations.
from pymatgen.symmetry.groups import SpaceGroup, SYMM_DATA
symmetry={"numbers":{},"symbols":{}}
for n in range(1,231):
    group=SpaceGroup.from_int_number(n)
    symmetry["numbers"][str(n)]=[op.as_xyz_str() for op in group.symmetry_ops]
for name in SYMM_DATA["space_group_encoding"]:
    group=SpaceGroup(name)
    key=name.replace(" ","").replace("_","").lower()
    symmetry["symbols"][key]=[op.as_xyz_str() for op in group.symmetry_ops]
(root/"rust/cavitas-io/src/desktop/space-groups.json").write_text(json.dumps(symmetry,separators=(",",":")))

# The same mmCIF fixture is also readable by ASE's CIF reader: underscore
# aliases duplicate its PDBx fields, so the oracle parses the very same bytes.
mm=out/"molecule.mmcif"
tags=["_atom_site.group_PDB","_atom_site.id","_atom_site.type_symbol","_atom_site.label_atom_id","_atom_site.label_comp_id","_atom_site.label_asym_id","_atom_site.label_entity_id","_atom_site.label_seq_id","_atom_site.Cartn_x","_atom_site.Cartn_y","_atom_site.Cartn_z","_atom_site.occupancy","_atom_site.B_iso_or_equiv","_atom_site.auth_seq_id","_atom_site.auth_comp_id","_atom_site.auth_asym_id","_atom_site.auth_atom_id","_atom_site.pdbx_PDB_model_num","_atom_site_type_symbol","_atom_site_Cartn_x","_atom_site_Cartn_y","_atom_site_Cartn_z"]
text="data_molecule\n"
for axis in ["a","b","c"]:text+=f"_cell.length_{axis} 12\n_cell_length_{axis} 12\n"
for angle in ["alpha","beta","gamma"]:text+=f"_cell.angle_{angle} 90\n_cell_angle_{angle} 90\n"
text+="loop_\n"+"\n".join(tags)+"\n"
for id,symbol,p in [(21,"C",[1,2,3]),(7,"O",[2,3,4]),(91,"H",[3,4,5])]:
    x,y,z=p;text+=f"ATOM {id} {symbol} {symbol}{id} MOL A 1 1 {x} {y} {z} 1 0 1 MOL A {symbol}{id} 1 {symbol} {x} {y} {z}\n"
mm.write_text(text+"#\n")
s=ase.io.read(mm,format="cif")
expect.append({"path":mm.name,"frames":[{"positions":s.positions.tolist(),"cell":s.cell.array.tolist(),"species":s.get_chemical_symbols(),"ids":[21,7,91]}]})
(out/"readers.expected.json").write_text(json.dumps(expect,separators=(",",":")))
print(json.dumps({"readerFiles":len(expect),"symmetryGroups":230}))

# The kernel's complete cache identity, including the empty-unit-start edge case.
from cavitas.studio.stream_store import layout_digest, run_id
from pymatgen.io.ase import AseAtomsAdaptor
import hashlib
cache_cases=[]
for name,positions in [("stream.extxyz",None),("host-stream.extxyz",True)]:
    if positions:
        primitive=Structure.from_file(root/"sample_data/Al_0co2-1.cif")
        atoms=AseAtomsAdaptor.get_atoms(primitive)
        ase.io.write(out/name,[atoms,atoms.copy()])
    atom_frames=ase.io.read(out/name,index=":")
    kernel=cavitas.View(cavitas.Trajectory.read(out/name,stream=True),cavities=[])
    encoded_stream=kernel.stream
    coords=np.stack([a.positions for a in atom_frames])
    ref=encoded_stream.reference
    raw=(out/name).read_bytes()
    sources=[{"name":name,"bytes":len(raw),"sha256":hashlib.sha256(raw).hexdigest()}]
    record={"schema":"cavitas-store/1","run":run_id(sources),"sources":sources,"frames":len(coords),"sites":len(ref),"layout":layout_digest(encoded_stream)}
    (out/"cache-bytes").mkdir(exist_ok=True)
    (out/"cache-bytes"/name).write_bytes(encoded_stream.chunk(0,0))
    cache_cases.append({"file":name,"record":record,"reference":encoded_stream.reference.tolist(),"units":[list(u) for u in encoded_stream.units]})
(out/"cache.expected.json").write_text(json.dumps(cache_cases,separators=(",",":")))
