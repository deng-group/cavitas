//! Range maxima over sphere centres. An augmented k-d tree avoids materializing every nearby duplicate sphere.

struct Node {
    low: [f64; 3],
    high: [f64; 3],
    best: usize,
    children: Option<(usize, usize)>,
    range: std::ops::Range<usize>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn equal_height_spheres_keep_the_first_original_index() {
        let tree = SphereIndex::new(&[-1.0,0.0,0.0, 1.0,0.0,0.0], &[3.0,3.0]);
        assert_eq!(tree.highest([0.0;3],1.0),0);
    }

    #[test]
    fn empty_index_has_no_matching_sphere() {
        assert_eq!(SphereIndex::new(&[],&[]).highest([0.0;3],1.0),-1);
    }
}

pub(crate) struct SphereIndex<'a> {
    points: &'a [f64],
    heights: &'a [f64],
    order: Vec<usize>,
    nodes: Vec<Node>,
}

impl<'a> SphereIndex<'a> {
    pub(crate) fn new(points: &'a [f64], heights: &'a [f64]) -> Self {
        let mut tree = Self { points, heights, order: (0..heights.len()).collect(), nodes: Vec::new() };
        if !heights.is_empty() { tree.build(0..heights.len()); }
        tree
    }

    fn better(&self, a: usize, b: usize) -> bool {
        let (x, y) = (self.heights[a], self.heights[b]);
        (x.is_nan() && !y.is_nan()) || x > y || ((x == y || (x.is_nan() && y.is_nan())) && a < b)
    }

    fn build(&mut self, range: std::ops::Range<usize>) -> usize {
        let mut low = [f64::INFINITY; 3];
        let mut high = [f64::NEG_INFINITY; 3];
        let mut best = self.order[range.start];
        for &i in &self.order[range.clone()] {
            for k in 0..3 {
                low[k] = low[k].min(self.points[3*i+k]);
                high[k] = high[k].max(self.points[3*i+k]);
            }
            if self.better(i, best) { best = i; }
        }
        let at = self.nodes.len();
        self.nodes.push(Node { low, high, best, children: None, range: range.clone() });
        let mut axis = 0;
        for k in 1..3 { if high[k]-low[k] > high[axis]-low[axis] { axis = k; } }
        if range.len() > 32 && high[axis] > low[axis] {
            let middle = range.start + range.len()/2;
            let points = self.points;
            self.order[range.clone()].select_nth_unstable_by(middle-range.start,
                |&a,&b| points[3*a+axis].total_cmp(&points[3*b+axis]).then(a.cmp(&b)));
            let left = self.build(range.start..middle);
            let right = self.build(middle..range.end);
            self.nodes[at].children = Some((left,right));
        }
        at
    }

    pub(crate) fn highest(&self, point: [f64; 3], radius: f64) -> i64 {
        let mut best = None;
        if !self.nodes.is_empty() { self.visit(0, point, radius*radius, &mut best); }
        best.map_or(-1, |i| i as i64)
    }

    fn visit(&self, at: usize, point: [f64;3], radius2: f64, best: &mut Option<usize>) {
        let node = &self.nodes[at];
        if best.is_some_and(|i| !self.better(node.best,i)) { return; }
        let mut nearest = 0.0;
        let mut farthest = 0.0;
        let mut scale = radius2 + 1.0;
        for (k, &p) in point.iter().enumerate() {
            let close = (node.low[k]-p).max(p-node.high[k]).max(0.0);
            let far = (node.low[k]-p).abs().max((node.high[k]-p).abs());
            nearest += close*close;
            farthest += far*far;
            scale += p*p + node.low[k]*node.low[k] + node.high[k]*node.high[k];
        }
        let guard = 64.0*f64::EPSILON*scale;
        if nearest > radius2 + guard { return; }
        if farthest < radius2 - guard { *best = Some(node.best); return; }
        if let Some((left,right)) = node.children {
            self.visit(left,point,radius2,best);
            self.visit(right,point,radius2,best);
        } else {
            for &i in &self.order[node.range.clone()] {
                if best.is_some_and(|b| !self.better(i,b)) { continue; }
                let x = self.points[3*i]-point[0];
                let y = self.points[3*i+1]-point[1];
                let z = self.points[3*i+2]-point[2];
                if x*x+y*y+z*z <= radius2 { *best = Some(i); }
            }
        }
    }
}
