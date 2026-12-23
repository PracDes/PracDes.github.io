import * as THREE from '../../vendor/three.module.min.js';
import { faceAxes } from '../core/drilling.js';
import { OPPOSITE, SIDE_AXIS } from '../core/geom.js';

const MM = 0.001;
const N = 16;
const edge = new THREE.Color(0xe4c274), bore = new THREE.Color(0x291e1a);
const manualEdge = new THREE.Color(0x96ceef);

export function drillingMarks(part, holes) {
  if (!holes?.length) return null;
  const vertices = [], colors = [], { box } = part;
  const coords = {};
  for (const hole of holes) {
    const { u, v } = hole, radius = hole.diameter / 2, inner = radius * 0.72;
    const rim = hole.manual ? manualEdge : edge;
    for (const face of hole.through ? [hole.face, OPPOSITE[hole.face]] : [hole.face]) {
      const [a1,a2] = faceAxes(face), axis = SIDE_AXIS[face];
      coords[axis] = (['r','t','f'].includes(face) ? 1 : -1) * (box.size(axis)/2 + 0.2);
      const vertex = (u,v,color) => {
        coords[a1] = u - box.size(a1)/2;
        coords[a2] = v - box.size(a2)/2;
        vertices.push(coords.x*MM,coords.y*MM,coords.z*MM);
        colors.push(color.r,color.g,color.b);
      };
      for (let i = 0; i < N; i++) {
        const a = i * Math.PI * 2 / N, b = (i + 1) * Math.PI * 2 / N;
        const arc = (angle, r, color) => vertex(u + r * Math.cos(angle), v + r * Math.sin(angle), color);
        vertex(u, v, bore); arc(a, inner, bore); arc(b, inner, bore);
        arc(a, inner, rim); arc(a, radius, rim); arc(b, radius, rim);
        arc(b, radius, rim); arc(b, inner, rim); arc(a, inner, rim);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide,
    toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  mesh.name = 'drilling-marks'; mesh.renderOrder = 2;
  return mesh;
}
